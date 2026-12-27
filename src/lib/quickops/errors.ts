

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;

  constructor(message: string, status: number, code: string, fields?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const validation = (message: string, fields?: Record<string, string>) =>
  new ApiError(message, 400, "validation_error", fields);
export const notFound = (message: string) => new ApiError(message, 404, "not_found");
