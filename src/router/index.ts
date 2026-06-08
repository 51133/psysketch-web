// src/router/index.ts
import { createRouter, createWebHistory } from 'vue-router';
import LoginView from '../views/LoginView.vue';
import Phq9View from '../views/Phq9View.vue'; // <--- 改用 PHQ-9 视图
import TaskView from '../views/TaskView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: LoginView },
    { path: '/phq9', component: Phq9View }, // <--- 改了这里
    { path: '/task', component: TaskView }
  ]
});

export default router;