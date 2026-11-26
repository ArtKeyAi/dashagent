// The frame side of the harness: the real runtime, then the dashboard, handed over the way a compiled dashboard
// script does it (`window.__dashagent.mount`).
import '../src/kit.css';
import { mount } from '../src/runtime';
import TemplateApp from '../template/App';
import SeoApp from '../../pipeline/examples/seo/dashboard/App';
import { TailoredApp } from './tailored';

const app = new URLSearchParams(location.search).get('app');
mount(app === 'tailored' ? TailoredApp : app === 'seo' ? SeoApp : TemplateApp);
