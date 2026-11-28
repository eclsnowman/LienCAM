// Production runtime with a read-only measurement seam into the exact bundled
// simulator instance. No simulator state or machine command is injected.
import { mergeConfig } from 'vite'
import base from '../../vite.config.mts'
import { execFileSync } from 'node:child_process'

const entry = 'virtual:control-bigjob-observer'
const source = execFileSync('git', ['rev-parse','HEAD'], {encoding:'utf8'}).trim()
export default mergeConfig(base, {
  plugins: [{
    name: 'control-bigjob-observer',
    resolveId(id) { if (id === `/${entry}` || id === entry) return `\0${entry}` },
    load(id) {
      if (id === `\0${entry}`) return `
        import {getMachineController} from '/src/lib/machine/machineSession.ts';
        import {useMachineControl} from '/src/store/machineControlStore.ts';
        import {useCamStore} from '/src/store/index.ts';
        window.__bigjobHooks = {getMachineController,useMachineControl,source:${JSON.stringify(source)}};
        window.__camStore = useCamStore;
      `
    },
    transformIndexHtml: {
      order: 'pre',
      handler() {
        return [{tag:'script',attrs:{type:'module',src:`/${entry}`},injectTo:'head'}]
      },
    },
  }],
  build: {outDir:'tools/capture/out/control-bigjob-build',minify:false},
})
