export interface NativeNotifier {
  notify(title: string, body: string, url?: string): void;
  muted: boolean;
}

export function createNotifier(): NativeNotifier {
  const notifier: NativeNotifier = {
    muted: false,
    notify(title, body, url) {
      if (notifier.muted || process.platform !== 'win32') return;
      void import('node-notifier')
        .then((mod) => {
          const notify = mod.default?.notify ?? mod.notify;
          notify?.({ title, message: body, wait: false, open: url });
        })
        .catch(() => {
          /* optional on this machine */
        });
    },
  };
  return notifier;
}
