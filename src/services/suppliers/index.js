import { config } from '../../config.js';
import { mockSupplier } from './mockSupplier.js';
import { reloadlySupplier } from './reloadlySupplier.js';

export function getActiveSupplier() {
  if (config.supplier.mode === 'reloadly' && reloadlySupplier.isConfigured()) {
    return reloadlySupplier;
  }
  return mockSupplier;
}
