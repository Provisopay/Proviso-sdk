// Task: S-05. Every contract error needs a plain message and a next step.

export class ProvisoError extends Error {
  readonly code: number;
  readonly nextStep: string;

  constructor(code: number, message: string, nextStep: string) {
    super(message);
    this.name = "ProvisoError";
    this.code = code;
    this.nextStep = nextStep;
  }
}
