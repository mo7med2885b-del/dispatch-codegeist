import React from 'react';
import ReactDOM from 'react-dom';
import { view } from '@forge/bridge';
import App from './App';

import '@atlaskit/css-reset';
import './styles.css';

// Use Atlassian design tokens (light/dark) so Dispatch looks native in Jira.
view.theme.enable().catch(() => {});

ReactDOM.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
  document.getElementById('root')
);
