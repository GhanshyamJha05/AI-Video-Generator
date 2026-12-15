export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode: number) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super("UNAUTHORIZED", message, 401);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super("NOT_FOUND", message, 404);
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super("VALIDATION_ERROR", message, 400);
  }
}

export class InsufficientCreditsError extends AppError {
  constructor(balance: number, required: number) {
    super(
      "INSUFFICIENT_CREDITS",
      `Insufficient credits: balance is ${balance}, but ${required} required.`,
      402,
    );
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(
      "RATE_LIMIT_EXCEEDED",
      `Too many requests. Please wait ${retryAfterSeconds}s before generating another clip.`,
      429,
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class DailyCeilingError extends AppError {
  constructor() {
    super(
      "DAILY_SPEND_CEILING",
      "Daily generation capacity has been reached. Please try again tomorrow.",
      503,
    );
  }
}

export class ModerationRejectedError extends AppError {
  readonly reasons: string[];

  constructor(message: string, reasons: string[] = []) {
    super("MODERATION_REJECTED", message, 422);
    this.reasons = reasons;
  }
}

export class ProviderError extends Error {
  readonly statusCode?: number;
  readonly errorType?: string;
  readonly isTimeout: boolean;
  readonly retryable?: boolean;

  constructor(
    message: string,
    opts?: {
      statusCode?: number;
      errorType?: string;
      isTimeout?: boolean;
      retryable?: boolean;
    },
  ) {
    super(message);
    this.name = "ProviderError";
    this.statusCode = opts?.statusCode;
    this.errorType = opts?.errorType;
    this.isTimeout = opts?.isTimeout ?? false;
    this.retryable = opts?.retryable;
  }
}
