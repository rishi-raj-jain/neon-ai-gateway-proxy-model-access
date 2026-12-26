import { modelAccess } from './policies/model-access';
import { requestLog } from './policies/request-log';
import type { Policy } from './types';

// before() and after() run in this order, and each forward() wraps the ones after it.
export const policies: Policy[] = [requestLog, modelAccess];
