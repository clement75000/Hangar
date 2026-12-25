export const PRODUCT = {
  name: 'Hangar',
  dataFolder: 'Hangar',
  id: 'com.clement75000.hangar',
} as const;
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
