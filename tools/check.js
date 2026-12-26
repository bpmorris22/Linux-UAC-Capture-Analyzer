// Pre-commit check for Linux-UAC-Analyzer.hta, run under the SAME JScript engine the HTA uses.
//
//   cscript //nologo tools\check.js            (checks ..\Linux-UAC-Analyzer.hta)
//   cscript //nologo tools\check.js <file.hta>
//
// Exit code 0 = PASS, 1 = FAIL, 2 = bad usage.
//
// WHY THIS EXISTS: parsing the script is not a sufficient check. An unterminated /* comment
// silently swallows everything up to the next */ and the file STILL parses cleanly, so a green
// new Function() can hide an app with whole functions missing. That is exactly what shipped in
// v1.3.0 and had to be hotfixed in v1.3.1 (the Users tab threw "populateUsersSel is undefined").
// Verified against that failure mode: injecting a runaway /* before rescoreAll passes stage 1 and
// is caught by stage 2.
//
//   stage 1  does it parse under JScript?
//   stage 2  are the functions we care about LIVE in the parsed scope, or comment text?
//   stage 3  does live code span the start, middle and end of the block?
//
// Counting /* against */ is deliberately NOT used: both tokens occur inside string and regex
// literals in this source (a stable surplus of ~12), so it false-positives. Position is the
// reliable signal, not token balance.
//
// When adding a significant function to the .hta, add it to SENTINELS below.

var fso = new ActiveXObject("Scripting.FileSystemObject");
var args = WScript.Arguments;
// default to the .hta one level up, so `cscript //nologo tools\check.js` just works from the repo root
var path = (args.length >= 1)
    ? args(0)
    : fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName)) + "\\Linux-UAC-Analyzer.hta";
if (!fso.FileExists(path)) { WScript.Echo("not found: " + path + "\nusage: cscript //nologo check.js [file.hta]"); WScript.Quit(2); }

var st = new ActiveXObject("ADODB.Stream");
st.Type = 2; st.Charset = "utf-8"; st.Open(); st.LoadFromFile(path);
var src = st.ReadText(); st.Close();

// pull the JScript block out of the HTA
var m = src.match(/<script[^>]*language\s*=\s*"?JScript"?[^>]*>([\s\S]*?)<\/script>/i);
if (!m) { WScript.Echo("FAIL: no <script language=JScript> block found"); WScript.Quit(1); }
var js = m[1];
WScript.Echo("script block: " + js.length + " chars, " + js.split("\n").length + " lines");

// ---- stage 1: does it parse? ----
// The body is wrapped in try/catch because top-level statements reference window/document, which do
// not exist under cscript. Function DECLARATIONS still hoist to the wrapper's scope, so the probe
// below sees them even when a top-level statement threw part-way through.
var fn = null;
try {
    fn = new Function(
        "var __r=null;\ntry{\n" + js + "\n}catch(__e){}\n" +
        "try{ __r={ v:(typeof APP_VERSION==='undefined'?null:APP_VERSION)," +
        "  probe:function(n){ try{ return typeof(eval(n)); }catch(e){ return 'MISSING'; } } }; }catch(__e2){}\n" +
        "return __r;");
} catch (e) {
    WScript.Echo("FAIL: syntax error: " + e.message);
    WScript.Quit(1);
}
WScript.Echo("stage 1 OK: parses under JScript");

// ---- stage 2: is the code actually LIVE (not swallowed by a runaway comment)? ----
var scope = null;
try { scope = fn(); } catch (e2) {
    WScript.Echo("FAIL: wrapper threw: " + e2.message);
    WScript.Quit(1);
}
if (!scope) { WScript.Echo("FAIL: APP_VERSION not defined - the script body did not execute"); WScript.Quit(1); }
WScript.Echo("stage 2: APP_VERSION = " + scope.v);

// Sentinels: a spread of functions from the top, middle and bottom of the file, plus every function
// touched by this change. If a runaway comment ate a region, its sentinel reports MISSING.
var SENTINELS = [
    "readUtf8", "writeUtf8", "readLines", "firstFile", "firstFolder",
    "parseCapture", "parseMeta", "parseProcesses", "parseProcDeep", "parseBodyfile",
    "implantHit", "implantArgRes", "rescoreAll", "correlatePersistence",
    "computeSecurity", "securityFindings", "secInvalidate",
    "logonSrcPath", "renderProcTree", "drawTable", "render", "setTab",
    "exportView", "generateReport", "init", "ensureAppIcon",
    "readLogLines", "writeBat", "canonIp", "cronEnvLine", "udevCommands", "isSetid", "sshDest",
    "dedupeFailedLogons", "fwStats", "distroEol", "procRunning", "iocSweepAll", "scanFileForIoc",
    "viewFilter", "filterRows", "sortRows", "showMoreRows", "showDetail", "copyDetail", "psVerifiedAsset"
];
var bad = [], i;
for (i = 0; i < SENTINELS.length; i++) {
    var t = scope.probe(SENTINELS[i]);
    if (t !== "function") bad.push(SENTINELS[i] + " (" + t + ")");
}
if (bad.length) {
    WScript.Echo("FAIL: " + bad.length + " sentinel(s) not live code: " + bad.join(", "));
    WScript.Quit(1);
}
WScript.Echo("stage 2 OK: all " + SENTINELS.length + " sentinels are live functions");

// ---- stage 3: does the live code SPAN the file? ----
// Counting /* against */ is not usable here - both tokens occur inside string and regex literals
// (the source has a stable 12-token surplus from those), so it false-positives. The real guard is
// positional: prove that live sentinels exist near the START, MIDDLE and END of the script block.
// A runaway comment truncates the file from its opening point onward, so a live function past that
// point is proof it did not happen.
function declAt(name) { var mm = js.match(new RegExp("\\nfunction\\s+" + name + "\\s*\\(")); return mm ? mm.index : -1; }
var zones = [["start", "readUtf8"], ["middle", "rescoreAll"], ["end", "init"]], zbad = [], zi;
for (zi = 0; zi < zones.length; zi++) {
    var at = declAt(zones[zi][1]);
    if (at < 0) { zbad.push(zones[zi][0] + ": " + zones[zi][1] + " declaration not found"); continue; }
    WScript.Echo("  " + zones[zi][0] + " zone: " + zones[zi][1] + " declared at " +
        Math.round(at * 100 / js.length) + "% of the block, live=" + (scope.probe(zones[zi][1]) === "function"));
    if (scope.probe(zones[zi][1]) !== "function") zbad.push(zones[zi][0] + ": " + zones[zi][1] + " not live");
}
if (zbad.length) { WScript.Echo("FAIL: " + zbad.join("; ")); WScript.Quit(1); }
WScript.Echo("stage 3 OK: live code spans start, middle and end of the block");

WScript.Echo("PASS");
WScript.Quit(0);
