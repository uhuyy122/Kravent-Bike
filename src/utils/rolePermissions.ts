import { UserRole } from '../types';

export const canManageOperations = (role: UserRole): boolean =>
  role === 'admin' || role === 'karyawan';

export const canViewFinancials = (role: UserRole): boolean =>
  role === 'admin' || role === 'staf';
