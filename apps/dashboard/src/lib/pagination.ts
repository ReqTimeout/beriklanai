/**
 * Pagination Utilities
 * Standardized pagination for all API responses and frontend queries
 */

export interface PaginationParams {
  page?: number;
  limit?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  filters?: Record<string, any>;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

export function paginateArray<T>(
  items: T[],
  params: PaginationParams
): PaginatedResponse<T> {
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(100, Math.max(1, params.limit || 20));
  const search = params.search?.toLowerCase().trim();
  const sortBy = params.sortBy || 'createdAt';
  const sortOrder = params.sortOrder || 'desc';

  let filtered = [...items];

  // Apply search filter
  if (search) {
    filtered = filtered.filter((item: any) => {
      const searchable = [
        item.nama,
        item.client_name,
        item.domain,
        item.email,
        item.service,
        item.status,
        item.phase,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return searchable.includes(search);
    });
  }

  // Apply custom filters
  if (params.filters) {
    Object.entries(params.filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        filtered = filtered.filter((item: any) => {
          const itemVal = item[key];
          if (typeof value === 'boolean') return itemVal === value;
          if (Array.isArray(value)) return value.includes(itemVal);
          return String(itemVal).toLowerCase() === String(value).toLowerCase();
        });
      }
    });
  }

  // Sort
  filtered.sort((a: any, b: any) => {
    const aVal = a[sortBy] ?? '';
    const bVal = b[sortBy] ?? '';
    const comparison = aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
    return sortOrder === 'asc' ? comparison : -comparison;
  });

  // Paginate
  const total = filtered.length;
  const totalPages = Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const end = start + limit;
  const data = filtered.slice(start, end);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
}

// SQL pagination helper for better-sqlite3
export function sqlPaginate(page: number = 1, limit: number = 20): { offset: number; limit: number } {
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(100, Math.max(1, limit));
  return {
    offset: (safePage - 1) * safeLimit,
    limit: safeLimit,
  };
}

// Generate pagination metadata for API response
export function paginationMeta(
  page: number,
  limit: number,
  total: number
) {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}