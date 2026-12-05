//! forksim's Rust VM runner: one ForkScript program per process.
//!
//! stdin:  `{ "source": "...", "bindings": { ... }, "options": { "timeoutMs": 450, "maxHeapBytes": 16777216, "maxOutputBytes": 2097152 } }`
//! stdout: one line in the `VmResult` shape the TypeScript VM settles into, plus the VM's own wall time:
//!         `{ "ok": true, "valueTruncated": false, "value": ..., "elapsedMs": 1.23 }` or
//!         `{ "ok": false, "error": { "kind": "TimeoutExceeded", "message": "...", "location": { "line": 1, "column": 0 } }, "elapsedMs": 450.1 }`
//!
//! The clock wraps `execute_with` only, so process start-up and JSON parsing aren't counted.

use forkscript::{Limits, ProgramOptions, Runtime};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::io::{self, Write};
use std::num::NonZeroU64;
use std::time::Instant;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    source: String,
    #[serde(default)]
    bindings: Map<String, Value>,
    options: Options,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Options {
    timeout_ms: NonZeroU64,
    #[serde(default)]
    max_heap_bytes: Option<u64>,
    #[serde(default)]
    max_output_bytes: Option<usize>,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request: Request = serde_json::from_reader(io::stdin().lock())?;
    let limits = Limits {
        timeout_ms: Some(request.options.timeout_ms.get()),
        max_heap_bytes: request.options.max_heap_bytes,
        max_output_bytes: request.options.max_output_bytes,
        ..Default::default()
    };
    let options = ProgramOptions::new().bindings(request.bindings);
    let runtime = Runtime::make().limits(limits);

    let started = Instant::now();
    let outcome = runtime.execute_with(request.source.as_str(), &options);
    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;

    let line = match outcome.result {
        // The value is written as the VM's own JSON text, so nothing re-encodes its numbers.
        Ok(value) => format!(
            "{{\"ok\":true,\"valueTruncated\":{},\"value\":{},\"elapsedMs\":{}}}",
            outcome.value_truncated,
            value.to_json_string(),
            json!(elapsed_ms)
        ),
        Err(error) => {
            let mut diagnostic = json!({ "kind": error.kind.name(), "message": error.message_lossy() });
            if let Some((line, column)) = error.location {
                // ForkScript counts columns from 1; the shared `SourceLocation` counts them from 0.
                diagnostic["location"] = json!({ "line": line, "column": column.saturating_sub(1) });
            }
            json!({ "ok": false, "error": diagnostic, "elapsedMs": elapsed_ms }).to_string()
        }
    };
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{line}")?;
    stdout.flush()?;
    Ok(())
}
