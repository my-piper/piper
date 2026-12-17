export const STORE_LAUNCH_MAX_HOURS = 25;

/**
 * How many launches one GET /api/launches/status may ask for: the backend
 * answers more with 400 (`MAX_STATUS_IDS` in
 * backend/packages/launches/launch-status.ts).
 */
export const MAX_STATUS_IDS = 100;
