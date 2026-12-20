<template>
  <nav
    class="flex min-h-[calc(100dvh-4rem)] items-center justify-center px-4 py-8"
    :aria-label="t('home.sections')"
    data-testid="home-sections"
  >
    <ul class="flex w-full max-w-sm flex-wrap justify-center gap-4 md:max-w-5xl">
      <li
        v-for="section in sections"
        :key="section.key"
        class="w-[calc(50%-0.5rem)] md:w-40 xl:w-48"
      >
        <NuxtLink
          :to="section.path"
          class="flex aspect-square flex-col items-center justify-center gap-3 rounded-box border-2 border-transparent bg-base-200 p-4 text-center transition duration-200 hover:border-base-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:scale-95"
          :data-testid="`home-section-${section.key}`"
        >
          <span class="indicator">
            <span
              v-if="section.badge > 0"
              class="indicator-item badge badge-error badge-sm"
              data-testid="home-section-badge"
            >
              {{ section.badge }}
            </span>
            <span class="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary text-primary-content">
              <Icon
                :name="section.icon"
                size="32"
              />
            </span>
          </span>
          <span class="text-lg font-semibold break-words">
            {{ section.title }}
          </span>
        </NuxtLink>
      </li>
    </ul>
  </nav>
</template>

<script setup lang="ts">
interface HomeSection {
  key: string
  path: string
  icon: string
  title: string
  badge: number
}

const { t } = useI18n()
const { user } = useAuthState()
const todoStore = useTodoStore()

const sections = computed((): HomeSection[] => {
  const userSections: HomeSection[] = [
    { key: 'budget', path: '/budget', icon: 'heroicons:banknotes', title: t('header.budget'), badge: 0 },
    { key: 'todo', path: '/todo', icon: 'heroicons:document-text', title: t('header.todo'), badge: todoStore.overdueCount },
    { key: 'docs', path: '/docs', icon: 'heroicons:identification', title: t('header.docs'), badge: 0 },
    { key: 'loved', path: '/loved', icon: 'heroicons:heart', title: t('header.loved'), badge: 0 },
  ]

  const adminSections: HomeSection[] = user.value?.isAdmin
    ? [{ key: 'metrics', path: '/metrics', icon: 'heroicons:chart-bar', title: t('header.metrics'), badge: 0 }]
    : []

  return userSections.concat(adminSections)
})
</script>
