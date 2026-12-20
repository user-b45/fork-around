import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'path'
import { lstat, open, realpath } from 'fs/promises'
import { randomUUID } from 'crypto'
import { parseJSONTheme } from './json-parser'
import { parseYAMLTheme } from './yaml-parser'
import { base16Definition } from '../adapters/base16-adapter'
import { adaptColors, inferBase } from '../adapters/vscode-adapter'
import { syntaxColors } from '../adapters/syntax-adapter'
import { isColor, isRecord, themeName } from '../theme-validation'
import { BaseTheme, ITheme } from '../theme-types'

const maxBytes = 2 * 1024 * 1024
const extensions = /^\.(jsonc?|ya?ml)$/i

interface IDefinition {
  readonly format?: ITheme['format']
  readonly name?: string
  readonly base?: BaseTheme
  readonly source: Record<string, string>
  readonly syntax: Record<string, string>
}

function parseDefinition(text: string, extension: string) {
  const data = /^\.ya?ml$/i.test(extension)
    ? parseYAMLTheme(text)
    : parseJSONTheme(text)
  if (!isRecord(data)) {
    throw new Error('Expected a VS Code color theme object.')
  }
  return data
}

// Resolve references inside the chosen directory only. Check each component
// before opening it so junctions, symlinks and network references are rejected.
async function includePath(root: string, parent: string, ref: unknown) {
  const unsafe = new Error(
    'Includes must be local theme files inside the selected folder.'
  )
  if (
    typeof ref !== 'string' ||
    !extensions.test(extname(ref)) ||
    /[:\\%?#]/.test(ref) ||
    isAbsolute(ref) ||
    ref
      .split('/')
      .some(
        part =>
          part === '..' ||
          (/[. ]$/.test(part) && part !== '.') ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
      )
  ) {
    throw unsafe
  }
  const target = resolve(dirname(parent), ref)
  const rel = relative(root, target)
  if (!rel || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw unsafe
  }
  let path = root
  for (const part of rel.split(sep)) {
    path = join(path, part)
    if ((await lstat(path)).isSymbolicLink()) {
      throw unsafe
    }
  }
  if (relative(target, await realpath(target)) !== '') {
    throw unsafe
  }
  return target
}

async function readLocalFile(path: string, limit: number) {
  const stats = await lstat(path)
  if (!stats.isFile() || stats.size > limit) {
    throw new Error('Choose regular theme files totaling at most 2 MB.')
  }
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(stats.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        buffer.length - offset,
        offset
      )
      if (!bytesRead) {
        throw new Error('The theme changed during import. Try again.')
      }
      offset += bytesRead
    }
    return buffer
  } finally {
    await handle.close()
  }
}

export async function importTheme(file: string): Promise<ITheme> {
  if (!isAbsolute(file) || /^[\\/]{2}/.test(file)) {
    throw new Error('Choose a local theme file.')
  }
  const root = await realpath(dirname(file))
  const seen = new Set<string>()
  let remaining = maxBytes
  async function load(path: string): Promise<IDefinition> {
    const extension = extname(path)
    if (!extensions.test(extension)) {
      throw new Error('Choose a JSON, JSONC, YAML or YML theme file.')
    }
    if (seen.has(path) || seen.size >= 8) {
      throw new Error('Circular or excessively nested theme include.')
    }
    seen.add(path)
    const bytes = await readLocalFile(path, remaining)
    remaining -= bytes.length
    const data = parseDefinition(bytes.toString('utf8'), extension)
    const parent =
      data.include === undefined
        ? undefined
        : await load(await includePath(root, path, data.include))
    const palette = base16Definition(data)
    const source: Record<string, string> = {
      ...parent?.source,
      ...palette?.colors,
    }
    if (isRecord(data.colors)) {
      for (const [key, value] of Object.entries(data.colors)) {
        if (isColor(value)) {
          source[key] = value
        }
      }
    }
    const base =
      data.type === 'dark' || data.type === 'light' ? data.type : parent?.base
    const name = palette?.name ?? data.name
    return {
      format: palette ? 'base16' : parent?.format,
      name: typeof name === 'string' ? name : undefined,
      base,
      source,
      syntax: {
        ...parent?.syntax,
        ...palette?.syntax,
        ...syntaxColors(data.tokenColors),
      },
    }
  }
  const definition = await load(join(root, basename(file)))
  const colors = { ...adaptColors(definition.source), ...definition.syntax }
  if (!Object.keys(colors).length) {
    throw new Error(
      'No supported colors found. Choose a VS Code color theme or a Base16 palette.'
    )
  }
  return {
    id: randomUUID(),
    format: definition.format,
    name: themeName(definition.name?.trim() || basename(file, extname(file))),
    base: definition.base ?? inferBase(colors),
    colors,
  }
}
