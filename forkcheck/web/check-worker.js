// Runs checks, lazy single-path spine replays, tree node expansions, and
// bounded subtree probes off the main thread.
import { checkModel, expandTreePrefix, inspectModelPath, probeModelPrefix } from './browser-engine.js'

self.onmessage = async ({ data }) => {
  const { id, type = 'check', source, options, branchPath } = data
  let result
  if (type === 'inspect') {
    result = await inspectModelPath(source, branchPath, options)
  } else if (type === 'expand') {
    result = await expandTreePrefix(source, branchPath, options)
  } else if (type === 'probe') {
    result = await probeModelPrefix(source, branchPath, options)
  } else {
    result = await checkModel(source, options)
  }
  self.postMessage({ id, type, result })
}
self.postMessage({ ready: true })
