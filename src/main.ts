import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { createPinia } from 'pinia'
import router from './router'  // <--- 新增这行

const app = createApp(App)

app.use(createPinia())
app.use(router) // <--- 新增这行

app.mount('#app')