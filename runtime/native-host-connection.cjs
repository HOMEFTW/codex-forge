'use strict';
// Main-process host connection layer: owns native app-server connection subscription,
// connection state, principal changes, and notification fan-out independently of any feature module.
class NativeHostConnection {
  constructor(report = () => {}) {
    this.report = report;
    this.connection = null;
    this.attached = false;
    this.epoch = 0;
    this.connectionDisposers = [];
    this.connectionListeners = new Set();
    this.notificationListeners = new Set();
    this.stateListeners = new Set();
    this.principalListeners = new Set();
  }
  onConnection(listener) {
    this.connectionListeners.add(listener);
    if (this.connection) this.emit([listener], this.connection);
    return () => this.connectionListeners.delete(listener);
  }
  onNotification(listener) {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }
  onConnectionState(listener) {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }
  onPrincipalChange(listener) {
    this.principalListeners.add(listener);
    return () => this.principalListeners.delete(listener);
  }
  emit(listeners, value) {
    for (const listener of [...listeners]) {
      try { listener(value); } catch (error) { this.report(error); }
    }
  }
  attach({ connections, hostId, readAgentMode, legacyApprovals = false }) {
    this.dispose();
    const attachment = {};
    this.attachment = attachment;
    this.readAgentMode = readAgentMode;
    this.legacyApprovals = legacyApprovals;
    try {
      this.unsubscribe = connections.subscribe(event => {
        if (this.attachment !== attachment || event.hostId !== hostId) return;
        if (event.type === 'removed') {
          if (event.connection === this.connection) this.bind(null);
        } else {
          this.bind(event.connection);
        }
      });
      this.bind(connections.getMaybeConnection(hostId));
      this.attached = true;
    } catch (error) {
      this.dispose();
      throw error;
    }
    return { dispose: () => { if (this.attachment === attachment) this.dispose(); } };
  }
  bind(connection) {
    if ((connection || null) === this.connection) return;
    this.connection = connection || null;
    this.epoch++;
    const binding = this.binding = {};
    for (const dispose of this.connectionDisposers.splice(0)) {
      try { dispose(); } catch (error) { this.report(error); }
    }
    if (connection) {
      const subscribe = (method, listeners, changesEpoch = false) => {
        if (typeof connection[method] !== 'function') return;
        this.connectionDisposers.push(connection[method](value => {
          if (binding !== this.binding) return;
          if (changesEpoch) this.epoch++;
          this.emit(listeners, value);
        }));
      };
      subscribe('registerInternalAuthenticatedPrincipalChangeHandler', this.principalListeners, true);
      subscribe('registerInternalConnectionStateHandler', this.stateListeners, true);
      subscribe('registerInternalNotificationHandler', this.notificationListeners);
    }
    this.emit(this.connectionListeners, this.connection);
  }
  dispose() {
    this.attached = false;
    this.attachment = null;
    this.readAgentMode = null;
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = null;
    try { unsubscribe?.(); } catch (error) { this.report(error); }
    this.bind(null);
  }
}
module.exports = { NativeHostConnection };
