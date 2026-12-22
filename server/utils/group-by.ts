export const groupBy = <T, K>(items: readonly T[], getKey: (item: T) => K): Map<K, T[]> =>
  items.reduce(
    (groups, item) => groups.set(getKey(item), [...(groups.get(getKey(item)) ?? []), item]),
    new Map<K, T[]>(),
  )
