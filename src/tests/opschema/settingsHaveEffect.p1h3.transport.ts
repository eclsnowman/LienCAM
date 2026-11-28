// P1-H3 settings guard: the in-process 3D transport its module mocks hand out. No imports, so
// a vi.mock factory can load it without pulling in the store.
export const transport = { client: null as unknown, mesh: null as unknown }
