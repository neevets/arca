import type { Registrar } from '../core/ipc/handle'
import type { Session } from '../session'

export function registerFinance(handle: Registrar, session: Session): void {
  const s = () => session.requireReady().services

  handle('accounts.list', (i) => s().accounts.list(i?.includeArchived ?? false))
  handle('accounts.create', (i) => s().accounts.create(i))
  handle('accounts.update', ({ id, ...data }) => s().accounts.update(id, data))
  handle('accounts.setArchived', ({ id, archived }) => s().accounts.setArchived(id, archived))
  handle('accounts.delete', ({ id }) => s().accounts.delete(id))
  handle('accounts.reorder', ({ ids }) => s().accounts.reorder(ids))
  handle('accounts.adjustBalance', (i) => s().accounts.adjustBalance(i))

  handle('categories.list', (i) => s().categories.list(i?.includeArchived ?? false))
  handle('categories.create', (i) => s().categories.create(i))
  handle('categories.update', ({ id, ...data }) => s().categories.update(id, data))
  handle('categories.setArchived', ({ id, archived }) => s().categories.setArchived(id, archived))
  handle('categories.delete', ({ id }) => s().categories.delete(id))

  handle('transactions.list', (i) => s().transactions.list(i))
  handle('transactions.get', ({ id }) => s().transactions.get(id))
  handle('transactions.create', (i) => s().transactions.create(i))
  handle('transactions.update', ({ id, ...data }) => s().transactions.update(id, data))
  handle('transactions.delete', ({ id }) => s().transactions.delete(id))
  handle('transactions.createTransfer', (i) => s().transactions.createTransfer(i))
  handle('transactions.updateTransfer', ({ transferId, ...data }) =>
    s().transactions.updateTransfer(transferId, data),
  )
  handle('transactions.recentDescriptions', ({ kind }) => s().transactions.recentDescriptions(kind))

  handle('budgets.overview', ({ month }) => s().budgets.overview(month))
  handle('budgets.set', ({ categoryId, month, amountCents }) =>
    s().budgets.set(categoryId, month, amountCents),
  )

  handle('pots.emergency', () => s().pots.emergency())
  handle('pots.configureEmergency', (i) => s().pots.configureEmergency(i))
  handle('pots.goals', (i) => s().pots.goals(i?.includeArchived ?? false))
  handle('pots.createGoal', (i) => s().pots.createGoal(i))
  handle('pots.updateGoal', ({ id, ...data }) => s().pots.updateGoal(id, data))
  handle('pots.setGoalArchived', ({ id, archived }) => s().pots.setGoalArchived(id, archived))
  handle('pots.deleteGoal', ({ id }) => s().pots.deleteGoal(id))
  handle('pots.movements', ({ potId }) => s().pots.movements(potId))
  handle('pots.addMovement', (i) => s().pots.addMovement(i))
  handle('pots.deleteMovement', ({ id }) => s().pots.deleteMovement(id))

  handle('dashboard.summary', ({ month }) => s().dashboard.summary(month))

  handle('recurring.list', ({ isBill }) => s().recurring.list(isBill))
  handle('recurring.create', (i) => s().recurring.create(i))
  handle('recurring.update', ({ id, data }) => s().recurring.update(id, data))
  handle('recurring.delete', ({ id }) => s().recurring.delete(id))
  handle('recurring.setActive', ({ id, active }) => s().recurring.setActive(id, active))
  handle('recurring.registerNext', ({ id, ...override }) =>
    s().recurring.registerNext(id, override),
  )
  handle('recurring.skipNext', ({ id }) => s().recurring.skipNext(id))
  handle('recurring.forecast', ({ month }) =>
    s().recurring.forecast(month, s().debts.calendar(month)),
  )

  handle('debts.list', (i) => s().debts.list(i?.includeArchived ?? false))
  handle('debts.create', (i) => s().debts.create(i))
  handle('debts.update', ({ id, ...data }) => s().debts.update(id, data))
  handle('debts.delete', ({ id }) => s().debts.delete(id))
  handle('debts.setArchived', ({ id, archived }) => s().debts.setArchived(id, archived))
  handle('debts.payments', ({ debtId }) => s().debts.payments(debtId))
  handle('debts.addPayment', (i) => s().debts.addPayment(i))
  handle('debts.deletePayment', ({ id }) => s().debts.deletePayment(id))
  handle('debts.suggestSplit', ({ debtId, amountCents }) =>
    s().debts.suggestSplit(debtId, amountCents),
  )
}
