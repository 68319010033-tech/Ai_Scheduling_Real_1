export class AppError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function assertOwner(record, userId, resourceName = 'Resource') {
  if (!record) {
    throw new AppError(404, 'NOT_FOUND', `${resourceName} not found`);
  }
  if (String(record.ownerId) !== String(userId)) {
    throw new AppError(403, 'FORBIDDEN', `You do not have access to this ${resourceName.toLowerCase()}`);
  }
}

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err, req, res, _next) {
  const requestId = req.requestId || 'unknown';

  // Multer upload limit errors
  if (err && err.name === 'MulterError') {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      error: {
        code: err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR',
        message: err.message,
        details: { field: err.field || null },
        requestId,
      },
    });
  }

  // Malformed JSON body
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
        details: null,
        requestId,
      },
    });
  }

  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        requestId,
      },
    });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error(`[${requestId}] Unhandled error:`, err);
  }

  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
      details: null,
      requestId,
    },
  });
}
