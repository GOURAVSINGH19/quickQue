

export class QueueError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "QueueError";
    this.status = status;
    this.code = code;
  }
}

export const validation = (message: string) => new QueueError(message, 400, "validation_error");
export const notFound = (message: string) => new QueueError(message, 404, "not_found");
export const conflict = (message: string) => new QueueError(message, 409, "conflict");
