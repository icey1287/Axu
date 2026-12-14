export class UserError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function need(condition, message, status) {
  if (!condition) throw new UserError(message, status)
  return condition
}
export const safeError = (error, fallback = '暂时无法完成，请稍后再试') =>
  error instanceof UserError ? error.message : fallback
