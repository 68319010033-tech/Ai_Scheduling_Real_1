import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './lib/preferences'
import ActionModal from './components/ActionModal.vue'
import App from './App.vue'
import router, { recoverFromChunkError } from './router'
import './style.css'

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  recoverFromChunkError()
})

createApp(App)
  .component('ActionModal', ActionModal)
  .use(createPinia())
  .use(router)
  .mount('#app')
