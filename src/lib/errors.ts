export function errorMessage(e: unknown): string {
  if (!e) return 'Something went wrong'
  const err = e as { message?: string; code?: string }
  if (err.message?.includes('Failed to fetch')) return 'No internet connection. Please try again.'
  if (err.code === '42501' && err.message?.includes('permission denied')) return 'You do not have permission to do that.'
  return err.message || 'Something went wrong'
}

/** True when a unique-violation on client_request_id means "already saved" (double tap / retry). */
export function isDuplicateSubmit(e: unknown): boolean {
  const err = e as { code?: string; message?: string }
  return err?.code === '23505' && Boolean(err.message?.includes('client_request_id') || err.message?.includes('_pkey'))
}
