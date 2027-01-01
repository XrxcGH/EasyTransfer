// @vitest-environment jsdom
import { act, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../../src/renderer/App'
import { fakeApi, show, updateStatus } from './setup'

const nav = (name: string): HTMLElement => within(screen.getByRole('navigation')).getByRole('button', { name })

test('Settings shows the update state, turns updates off, and checks now', async () => {
  const api = fakeApi()
  const { user } = show(<App api={api} />)
  await screen.findByRole('navigation')
  await user.click(nav('Settings'))
  await user.click(await screen.findByRole('checkbox', { name: 'Update automatically' }))
  expect(api.updates.setAutomatic).toHaveBeenCalledWith(false)
  await user.click(screen.getByRole('button', { name: 'Check for updates' }))
  expect(api.updates.check).toHaveBeenCalled()
  await act(async () => { api.sendUpdate(updateStatus({ state: 'ready', version: '1.2.0' })) })
  expect(screen.getByRole('status').textContent).toBe('Version 1.2.0 installs when you close OverEasy.')
})

test('a Mac is told about a new version and offered its download', async () => {
  const api = fakeApi()
  const { user } = show(<App api={api} />)
  await screen.findByRole('navigation')
  await act(async () => { api.sendUpdate(updateStatus({ manual: true, state: 'available', version: '1.2.0' })) })
  await user.click(nav('Update available'))
  await user.click(screen.getByRole('button', { name: 'Download version 1.2.0' }))
  expect(api.updates.get).toHaveBeenCalled()
})
