type Subscription<T> = {
  listener: (d: T) => void;
  once: boolean;
};

/** A typed version of event emitter. */
export class Listener<T> {
  private readonly listeners: Subscription<T>[] = [];
  private readonly doneListeners: (() => void)[] = [];

  emit(data: T) {
    const snapshot = this.listeners.slice();
    for (const subscription of snapshot) {
      if (subscription.once) {
        const index = this.listeners.indexOf(subscription);
        if (index !== -1) {
          this.listeners.splice(index, 1);
        }
      }
      subscription.listener(data);
    }
  }

  on(listener: (d: T) => void) {
    this.listeners.push({ listener, once: false });
    return this;
  }

  /** Remove the most recently added matching registration for `listener`. */
  off(listener: (d: T) => void) {
    for (let i = this.listeners.length - 1; i >= 0; i--) {
      if (this.listeners[i].listener === listener) {
        this.listeners.splice(i, 1);
        break;
      }
    }
    return this;
  }

  once(listener: (d: T) => void) {
    this.listeners.push({ listener, once: true });
    return this;
  }

  onceDone(listener: () => void) {
    this.doneListeners.push(listener);
    return this;
  }

  markDone() {
    const snapshot = this.doneListeners.slice();
    this.doneListeners.length = 0;
    try {
      for (const listener of snapshot) {
        listener();
      }
    } finally {
      this.listeners.length = 0;
      this.doneListeners.length = 0;
    }
  }

  /** Return a callback that will emit events. */
  callbackHandler(): (req: T) => Promise<void> {
    return async (req) => {
      // to avoid deadlocks and since we don't care about that signal,
      // we simply return the response immediately and process the emitting
      // later
      globalThis.setTimeout(() => this.emit(req), 0);
    };
  }
}
