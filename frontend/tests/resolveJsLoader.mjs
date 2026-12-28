import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL))
      const withJs = resolve(parentDir, `${specifier}.js`)
      if (existsSync(withJs)) {
        return { url: pathToFileURL(withJs).href, shortCircuit: true }
      }
      const withIndex = resolve(parentDir, specifier, 'index.js')
      if (existsSync(withIndex)) {
        return { url: pathToFileURL(withIndex).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.includes('/frontend/src/') && url.endsWith('.js')) {
      const source = readFileSync(fileURLToPath(url), 'utf8')
      if (source.includes('import.meta.env')) {
        return {
          format: 'module',
          source: source.replace(/import\.meta\.env/g, '({ DEV: true, PROD: false, MODE: "test" })'),
          shortCircuit: true,
        }
      }
    }
    return nextLoad(url, context)
  },
})
