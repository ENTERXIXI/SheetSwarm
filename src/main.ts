import './ui/styles.css';
import { mountSheetSwarmApp } from './ui/app';

const root = document.getElementById('app');
if (root) {
  mountSheetSwarmApp(root);
}
