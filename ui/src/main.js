import '@fontsource-variable/nunito'; // bundled: the app works offline
import './styles.css';
import { mount } from 'svelte';
import App from './App.svelte';

export default mount(App, { target: document.getElementById('app') });
