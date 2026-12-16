export interface ReadyStep {
  id: string;
  label: string;
  done: boolean;
}

export class ReadyState {
  ready = false;
  readonly steps: ReadyStep[] = [
    { id: 'server', label: 'Starting server', done: false },
    { id: 'player', label: 'Starting player', done: false },
    { id: 'scan', label: 'Scanning music', done: false },
  ];

  mark(id: string): void {
    const step = this.steps.find((item) => item.id === id);
    if (step) step.done = true;
    this.ready = this.steps.every((item) => item.done);
  }

  view(): { ready: boolean; steps: ReadyStep[] } {
    return { ready: this.ready, steps: this.steps.map((step) => ({ ...step })) };
  }
}
