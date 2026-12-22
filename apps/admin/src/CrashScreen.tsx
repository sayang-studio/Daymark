// What shows when a screen can't be drawn, instead of a blank page: most often its code is gone
// from the server because Daymark was updated while the tab was open, which a reload puts right.
import { Component, type ReactNode } from 'react';

export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page">
        <p className="notice error" role="alert">
          This page couldn’t be shown. Daymark may have been updated since you opened it.
        </p>
        <div>
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Reload the page
          </button>
        </div>
      </main>
    );
  }
}
