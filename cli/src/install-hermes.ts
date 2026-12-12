import {
  isMap,
  isScalar,
  isSeq,
  parseDocument,
  type Scalar,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml'

const plugin = 'platforms/talaria'
const enabledValue = `["${plugin}"]`
const enabledEntry = `enabled: ${enabledValue}`
const pluginsValue = `{ ${enabledEntry} }`
const pluginsEntry = `plugins: ${pluginsValue}`

function matches(item: unknown) {
  return isScalar(item) && (item.value === plugin || item.value === 'talaria')
}

function fillNull(source: string, node: Scalar, value: string) {
  if (node.anchor || !node.range) throw new Error('Expected a standalone Hermes setting')
  const [start, end] = node.range
  const prefix = source.slice(0, start)
  const space = prefix && !/\s$/.test(prefix) ? ' ' : ''
  const padding = source[end] === '#' ? ' ' : ''
  return `${prefix}${space}${value}${padding}${source.slice(end)}`
}

function addSetting(source: string, map: YAMLMap, name: string, value: string) {
  // A flow mapping can contain a key with neither a colon nor a value.
  const key = map.items.find(({ key }) => isScalar(key) && key.value === name)?.key
  if (isScalar(key) && key.range) {
    const end = key.range[1]
    return `${source.slice(0, end)}: ${value}${source.slice(end)}`
  }
  return firstEntry(source, map, `${name}: ${value}`, true)
}

// Edit only the selected YAML source range. Serializing the whole document can
// reformat unrelated platform settings and change how Hermes reads scalars.
function firstEntry(
  source: string,
  collection: YAMLMap | YAMLSeq,
  value: string,
  install: boolean,
) {
  const token = collection.srcToken
  if (!token || !('items' in token)) throw new Error('Unsupported Hermes config')
  const flow = token.type === 'flow-collection'
  const start = token.offset + (flow ? 1 : 0)
  const others = install ? collection.items.length : collection.items.length - 1
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const separator = flow ? (others ? ', ' : '') : newline + ' '.repeat(token.indent)
  const entry = value + separator
  if (install) return source.slice(0, start) + entry + source.slice(start)
  if (!source.startsWith(entry, start)) return source
  if (flow && source[start + entry.length] === '#') return source
  if (flow && !others && token.items.some((item) => !item.value)) return source
  return source.slice(0, start) + source.slice(start + entry.length)
}

function remove(source: string, list: YAMLSeq, index: number) {
  const token = list.srcToken
  if (token?.type !== 'block-seq' && token?.type !== 'flow-collection')
    throw new Error('Invalid Hermes plugin list')
  const item = token.items[index]
  const node = list.items[index]
  if (!isScalar(node) || node.anchor || !node.range || !item?.value || !list.range)
    throw new Error('Invalid Hermes plugin entry')
  if (list.items.length === 1) {
    const [start, end] = list.range
    if (list.flow) return `${source.slice(0, start)}[]${source.slice(end)}`
    return `${source.slice(0, start)}  []${source.slice(node.range[1])}`
  }
  if (token.type === 'flow-collection') {
    const start = item.start.find((t) => t.type === 'comma')?.offset ?? item.value.offset
    if (index === 0) {
      const comma = token.items[1]?.start.find((t) => t.type === 'comma')
      if (!comma) throw new Error('Invalid Hermes plugin list')
      return source.slice(0, start) + source.slice(comma.offset + 1)
    }
    return source.slice(0, start) + source.slice(node.range[1])
  }
  const dash = item.start.find((t) => t.type === 'seq-item-ind')
  if (!dash) throw new Error('Invalid Hermes plugin entry')
  return source.slice(0, dash.offset - token.indent) + source.slice(node.range[2])
}

export function pluginConfig(source: string, install: boolean): string {
  const doc = parseDocument(source, { keepSourceTokens: true, prettyErrors: false })
  if (doc.errors.length) throw new Error('Invalid Hermes config.yaml')
  const root = doc.contents
  if (!root) return install ? `${pluginsEntry}\n${source}` : source
  if (isScalar(root) && root.value === null)
    return install ? fillNull(source, root, `{ ${pluginsEntry} }`) : source
  if (!isMap(root)) throw new Error('Expected a mapping in Hermes config.yaml')
  const plugins = root.get('plugins', true)
  if (!plugins) return install ? addSetting(source, root, 'plugins', pluginsValue) : source
  if (isScalar(plugins) && plugins.value === null)
    return install ? fillNull(source, plugins, pluginsValue) : source
  if (!isMap(plugins) || plugins.anchor)
    throw new Error('Expected a standalone mapping for Hermes plugins')
  const disabled = plugins.get('disabled', true)
  if (isSeq(disabled)) {
    const index = disabled.items.findIndex(matches)
    if (index >= 0) {
      if (disabled.anchor) throw new Error('Expected a standalone list for Hermes plugins.disabled')
      return pluginConfig(remove(source, disabled, index), install)
    }
  }
  const list = plugins.get('enabled', true)
  if (!list) return install ? addSetting(source, plugins, 'enabled', enabledValue) : source
  if (isScalar(list) && list.value === null)
    return install ? fillNull(source, list, enabledValue) : source
  if (!isSeq(list) || list.anchor)
    throw new Error('Expected a standalone list for Hermes plugins.enabled')
  const index = list.items.findIndex(matches)
  if (install && index < 0)
    return firstEntry(source, list, list.flow ? plugin : `- ${plugin}`, true)
  if (!install && index >= 0) {
    const withoutPlugins = firstEntry(source, root, pluginsEntry, false)
    if (withoutPlugins !== source) return withoutPlugins
    const withoutEnabled = firstEntry(source, plugins, enabledEntry, false)
    if (withoutEnabled !== source) return withoutEnabled
    if (list.flow && index === 0) {
      const withoutEntry = firstEntry(source, list, plugin, false)
      if (withoutEntry !== source) return pluginConfig(withoutEntry, false)
    }
    return pluginConfig(remove(source, list, index), false)
  }
  return source
}

export function pluginEnv(source: string, secret?: string) {
  const rest = source.replace(
    /^[ \t]*(?:export[ \t]+)?TALARIA_(?:URL|SECRET|HOME_CHANNEL|ALLOWED_USERS)[ \t]*=.*(?:\r?\n|$)/gm,
    '',
  )
  if (!secret) return rest
  return `TALARIA_URL=ws://127.0.0.1:7720/api/plugin
TALARIA_SECRET=${secret}
TALARIA_HOME_CHANNEL=home
TALARIA_ALLOWED_USERS=owner
${rest}`
}
