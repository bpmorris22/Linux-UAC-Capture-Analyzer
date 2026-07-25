# tools

## check.js - pre-commit check for the HTA

Run before committing a change to `Linux-UAC-Analyzer.hta`:

```
cscript //nologo tools\check.js
```

Exit code 0 = PASS, 1 = FAIL. It runs under the same JScript engine the HTA uses, and checks three
things:

1. **Does it parse?** (`new Function` over the extracted `<script>` block)
2. **Is the code live?** A list of sentinel functions must exist as real functions in the parsed
   scope, not as text inside a comment.
3. **Does live code span the file?** Sentinels near the start, middle and end must all be live.

Stage 2 is the point of the tool. Parsing alone is not enough: an unterminated `/*` swallows
everything up to the next `*/` and the file still parses cleanly, so a green parse can hide an app
with whole functions missing. That is what shipped in v1.3.0 and was hotfixed in v1.3.1 (the Users
tab threw `populateUsersSel is undefined`). The check is verified against that failure mode.

Counting `/*` against `*/` is deliberately not used - both tokens appear inside string and regex
literals in this source, so the balance is permanently off by about 12 and would false-positive.

**When you add a significant function to the HTA, add it to `SENTINELS` in check.js.**

## Measuring performance

Two things to know before optimizing this app, both learned the hard way:

- **The `[perf]` step timings in `parse_log_*.txt` are cold-cache numbers.** A step that reads many
  small files reports its first-touch filesystem and antivirus cost, not its CPU cost. One log put
  the per-pid `/proc` step at 10.2 s of a 22.2 s parse; re-run warm, the same step is 400-800 ms and
  the whole parse is about 6.4 s. Re-run warm before believing a step is slow.
- **Alternate the order of the things you are comparing.** In a fixed A-then-B benchmark over the
  filesystem, whichever runs first absorbs the first-touch cost for the other and loses. Reversing
  the order reversed the conclusion in both benchmarks below.

Two optimizations that look obvious, were measured, and are **worse** (see the comments at
`readUtf8` and `parseBodyfile`):

| idea | measured result |
|---|---|
| Reuse one `ADODB.Stream` across reads instead of one per file | slower: 483 ms vs 302 ms mean over 640 files |
| Read the bodyfile incrementally instead of whole-file + `split` | 20-30x slower: 87 s chunked / 65 s per-line vs 3.0 s, on a real 200 MB bodyfile |

The wins that did hold were on the **render** path - work repeated on every redraw, which the parse
logs never measure.
