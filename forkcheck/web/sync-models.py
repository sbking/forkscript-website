#!/usr/bin/env python3
"""Regenerate web/models.js from forkcheck/models/*.ts."""
import json
import pathlib
import sys

web = pathlib.Path(__file__).resolve().parent
models = web.parent / 'models'

CATALOG = [
    (
        'fencing-lock',
        'Fencing Lock',
        'A lease holder pauses for GC while its lease expires and another writer takes over. Does storage reject the stale token?',
        'Storage accepts any token without checking its fence.',
        'Storage rejects any token older than its highest accepted fence.',
    ),
    (
        'token-refresh',
        'Token Refresh Stampede',
        'Two concurrent API calls hit 401 on a single-use OAuth refresh token server. Reusing a rotated token revokes the session.',
        'Both requests independently send the same refresh token.',
        'Concurrent callers join the single in-flight refresh.',
    ),
    (
        'optimistic-ui',
        'Optimistic UI Race',
        'A user types "fork" then "forkscript". Variable network latency lets the older response arrive after the newer one.',
        'Every response overwrites the displayed results unconditionally.',
        'Responses check that their requestId is still the latest.',
    ),
    (
        'cache-stampede',
        'Cache Invalidation Race',
        'A reader loads v1 from the DB and yields; a writer updates the DB to v2 and invalidates the cache before the reader populates it.',
        'Reader writes stale v1 into the cache after invalidation.',
        'Cache rejects writes older than the invalidation watermark.',
    ),
    (
        'webhook-saga',
        'Webhook Saga',
        'At-least-once payment and refund webhooks race a fulfillment worker that can crash before acknowledging a shipment.',
        'Handlers ship after cancel and issue duplicate refunds/shipments.',
        'Idempotency keys and cancellation checks guard every side effect.',
    ),
    (
        'outbox-relay',
        'Transactional Outbox',
        'An outbox relay can restart before marking sent, and consumer visibility timeouts can redeliver the same order event.',
        'Payment sink charges every delivery without deduplicating.',
        'Payment sink deduplicates charges atomically by eventId.',
    ),
    (
        'child-cancel',
        'Child Task Cancellation',
        'A parent cancels a running worker and spawns a replacement scope while the old worker’s completion is still in flight.',
        'Stale child completion reactivates or overwrites the parent scope.',
        'Completions verify both active phase and generation match.',
    ),
    (
        'bank-transfer',
        'Async Bank Transfer',
        'Real async/await read-modify-write race: transfer() reads checking, awaits, and writes back while deposit() adds +20.',
        'transfer() and deposit() interleave across await.',
        'Operations serialize through a promise chain.',
    ),
]

entries = [
    {
        'id': id,
        'name': name,
        'blurb': blurb,
        'variants': {
            'buggy': {
                'file': f'models/{id}.ts',
                'summary': buggy,
                'source': (models / f'{id}.ts').read_text(),
            },
            'fixed': {
                'file': f'models/{id}-fixed.ts',
                'summary': fixed,
                'source': (models / f'{id}-fixed.ts').read_text(),
            },
        },
    }
    for id, name, blurb, buggy, fixed in CATALOG
]

output = '\n'.join([
    '// Generated from forkcheck/models/*.ts. Regenerate with python3 web/sync-models.py.',
    '',
    'export const MODELS = ' + json.dumps(entries, indent=2, ensure_ascii=False),
    '',
])

target = web / 'models.js'
if '--check' in sys.argv:
    sys.exit(0 if target.read_text() == output else 'web/models.js is out of date')
target.write_text(output)
print(f'wrote {target} ({len(entries)} scenarios)')
