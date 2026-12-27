import { fixedPages } from './terms'

export const screens = {
  auth: '인증',
  home: fixedPages.home.title,
  accounts: fixedPages.accounts.title,
  watch: fixedPages.watch.title,
  stock: '종목 정보',
} as const
