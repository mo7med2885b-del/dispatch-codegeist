import React from 'react';
import ReactDOM from 'react-dom';
import { view } from '@forge/bridge';
import App from './App';

import '@atlaskit/css-reset';
import './styles.css';

// Use Atlassian design tokens (light/dark) so Dispatch looks native in Jira.
view.theme.enable().catch(() => {});

/** Shows a readable message instead of a blank page if something crashes. */
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error('Dispatch crashed', error, info); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: 'sans-serif' }}>
          <h2>Dispatch hit an error</h2>
          <pre style={{ whiteSpace: 'pre-wrap' }}>{String(this.state.error && (this.state.error.stack || this.state.error.message))}</pre>
          <button onClick={() => window.location.reload()}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

window.addEventListener('error', (e) => {
  const el = document.getElementById('boot-error');
  if (el) el.textContent = `Startup error: ${e.message}`;
});

ReactDOM.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
  document.getElementById('root')
);
