/**
 * Input Validation Utilities
 * Centralized validation for all API inputs
 */

export type ValidationResult = {
  valid: boolean;
  errors: string[];
  sanitized?: Record<string, any>;
};

// Validators
export function validateRequired(value: any, fieldName: string): string | null {
  if (value === undefined || value === null || value === '') {
    return `${fieldName} is required`;
  }
  return null;
}

export function validateString(value: any, fieldName: string, options?: {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}): string | null {
  if (typeof value !== 'string') {
    return `${fieldName} must be a string`;
  }
  if (options?.minLength && value.length < options.minLength) {
    return `${fieldName} must be at least ${options.minLength} characters`;
  }
  if (options?.maxLength && value.length > options.maxLength) {
    return `${fieldName} must be at most ${options.maxLength} characters`;
  }
  if (options?.pattern && !options.pattern.test(value)) {
    return `${fieldName} format is invalid`;
  }
  return null;
}

export function validateEmail(value: any): string | null {
  if (typeof value !== 'string') return 'Email must be a string';
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(value)) return 'Invalid email format';
  return null;
}

export function validateNumber(value: any, fieldName: string, options?: {
  min?: number;
  max?: number;
  integer?: boolean;
}): string | null {
  if (typeof value !== 'number' || isNaN(value)) {
    return `${fieldName} must be a valid number`;
  }
  if (options?.integer && !Number.isInteger(value)) {
    return `${fieldName} must be an integer`;
  }
  if (options?.min !== undefined && value < options.min) {
    return `${fieldName} must be at least ${options.min}`;
  }
  if (options?.max !== undefined && value > options.max) {
    return `${fieldName} must be at most ${options.max}`;
  }
  return null;
}

export function validateEnum(value: any, fieldName: string, allowed: any[]): string | null {
  if (!allowed.includes(value)) {
    return `${fieldName} must be one of: ${allowed.join(', ')}`;
  }
  return null;
}

export function validateObjectId(value: any, fieldName: string): string | null {
  if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) {
    return `${fieldName} must be a valid ObjectId`;
  }
  return null;
}

export function validateUrl(value: any, fieldName: string): string | null {
  if (typeof value !== 'string') return `${fieldName} must be a string`;
  try {
    new URL(value);
    return null;
  } catch {
    return `${fieldName} must be a valid URL`;
  }
}

// Schema-based validation
export function validateSchema(data: Record<string, any>, schema: Record<string, (v: any) => string | null>): ValidationResult {
  const errors: string[] = [];
  const sanitized: Record<string, any> = {};

  for (const [field, validator] of Object.entries(schema)) {
    const error = validator(data[field]);
    if (error) {
      errors.push(error);
    } else {
      sanitized[field] = data[field];
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized,
  };
}

// Common schemas
export const schemas = {
  clientOnboard: {
    nama: (v: any) => validateRequired(v, 'Nama'),
    email: (v: any) => validateRequired(v, 'Email') || validateEmail(v),
    domain: (v: any) => validateRequired(v, 'Domain') || validateUrl(v, 'Domain'),
    layanan: (v: any) => validateRequired(v, 'Layanan'),
    status: (v: any) => validateEnum(v, 'Status', ['active', 'inactive', 'pending']),
  },
  actionTrigger: {
    client_id: (v: any) => validateRequired(v, 'Client ID'),
    action_type: (v: any) => validateRequired(v, 'Action type'),
    params: (v: any) => {
      if (v && typeof v !== 'object') return 'Params must be an object';
      return null;
    },
  },
  pagination: {
    page: (v: any) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Page', { min: 1, integer: true });
    },
    limit: (v: any) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Limit', { min: 1, max: 100, integer: true });
    },
  },
};

// Express middleware for input validation
export function validateBody(schema: Record<string, (v: any) => string | null>) {
  return (req: any, res: any, next: Function) => {
    const result = validateSchema(req.body || {}, schema);
    if (!result.valid) {
      return res.status(400).json({
        error: 'Validation failed',
        details: result.errors,
      });
    }
    req.validatedBody = result.sanitized;
    next();
  };
}