//! First-run wizard. Every block is optional: whatever is skipped can be set up later from
//! its own section. Everything is applied in a single transaction.

use serde::Deserialize;

use crate::dates::{add_months_anchored, days_in_month, make_date, month_of, Frequency};
use crate::db::{seed, Ctx};
use crate::error::Result;
use crate::input;
use crate::messages as msg;
use crate::modules::settings::{self, CURRENCIES};
use crate::modules::{accounts, budgets, pots, recurring};

const ACCOUNT_COLORS: [&str; 6] = ["blue", "emerald", "violet", "amber", "sky", "pink"];
const ESSENTIAL_KEYS: &[&str] = &["housing", "utilities", "food", "transport", "health", "insurance", "debts"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingAccount {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub balance_cents: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingIncome {
    pub name: String,
    pub amount_cents: i64,
    pub day_of_month: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EssentialExpense {
    pub category_key: String,
    pub amount_cents: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavingsGoal {
    pub name: String,
    pub target_cents: i64,
    pub target_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmergencyFund {
    pub target_months: i64,
    pub current_cents: i64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BackupChoice {
    pub enable: bool,
    pub password: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingInput {
    pub user_name: String,
    pub currency: String,
    pub accounts: Vec<OnboardingAccount>,
    pub income: Option<OnboardingIncome>,
    pub essential_expenses: Vec<EssentialExpense>,
    pub savings_goal: Option<SavingsGoal>,
    pub emergency_fund: Option<EmergencyFund>,
    pub backup: BackupChoice,
}

impl OnboardingInput {
    pub fn validated(self) -> Result<Self> {
        if self.accounts.len() > 20 {
            return Err(crate::error::AppError::field("accounts", msg::INVALID_DATA));
        }
        if self.essential_expenses.len() > 10 {
            return Err(crate::error::AppError::field("essentialExpenses", msg::INVALID_DATA));
        }
        let accounts = self
            .accounts
            .into_iter()
            .enumerate()
            .map(|(i, a)| {
                Ok(OnboardingAccount {
                    name: input::name(&format!("accounts.{i}.name"), &a.name)?,
                    kind: input::one_of(&format!("accounts.{i}.type"), &a.kind, accounts::ACCOUNT_TYPES)?,
                    balance_cents: input::cents(&format!("accounts.{i}.balanceCents"), a.balance_cents)?,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let essential_expenses = self
            .essential_expenses
            .into_iter()
            .enumerate()
            .map(|(i, e)| {
                Ok(EssentialExpense {
                    category_key: input::one_of(
                        &format!("essentialExpenses.{i}.categoryKey"),
                        &e.category_key,
                        ESSENTIAL_KEYS,
                    )?,
                    amount_cents: input::positive_cents(&format!("essentialExpenses.{i}.amountCents"), e.amount_cents)?,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            user_name: input::text("userName", &self.user_name, 60)?,
            currency: input::one_of("currency", &self.currency, CURRENCIES)?,
            accounts,
            income: self
                .income
                .map(|i| {
                    Ok::<_, crate::error::AppError>(OnboardingIncome {
                        name: input::name("income.name", &i.name)?,
                        amount_cents: input::positive_cents("income.amountCents", i.amount_cents)?,
                        day_of_month: input::int_range("income.dayOfMonth", i.day_of_month, 1, 31)?,
                    })
                })
                .transpose()?,
            essential_expenses,
            savings_goal: self
                .savings_goal
                .map(|g| {
                    Ok::<_, crate::error::AppError>(SavingsGoal {
                        name: input::name("savingsGoal.name", &g.name)?,
                        target_cents: input::positive_cents("savingsGoal.targetCents", g.target_cents)?,
                        target_date: input::opt_date("savingsGoal.targetDate", g.target_date.as_deref())?,
                    })
                })
                .transpose()?,
            emergency_fund: self
                .emergency_fund
                .map(|f| {
                    Ok::<_, crate::error::AppError>(EmergencyFund {
                        target_months: input::int_range("emergencyFund.targetMonths", f.target_months, 1, 24)?,
                        current_cents: input::non_negative_cents("emergencyFund.currentCents", f.current_cents)?,
                    })
                })
                .transpose()?,
            backup: BackupChoice {
                enable: self.backup.enable,
                password: self.backup.password.map(|p| input::password("backup.password", &p)).transpose()?,
            },
        })
    }
}

/// First date on or after `today` falling on that day of the month (clamped to month end).
pub fn next_day_of_month(today: &str, day: u32) -> String {
    let y: i32 = today[0..4].parse().unwrap_or(1970);
    let m: u32 = today[5..7].parse().unwrap_or(1);
    let candidate = make_date(y, m, day.min(days_in_month(y, m)));
    if candidate.as_str() >= today {
        candidate
    } else {
        add_months_anchored(&candidate, 1, Some(day))
    }
}

pub fn complete(ctx: &Ctx, input: &OnboardingInput, default_backup_folder: &str) -> Result<()> {
    ctx.tx(|| {
        let today = ctx.today();
        settings::set_user_name(ctx, &input.user_name)?;
        settings::set_currency(ctx, &input.currency)?;

        let created = input
            .accounts
            .iter()
            .enumerate()
            .map(|(i, a)| {
                accounts::create(
                    ctx,
                    &accounts::CreateAccountInput {
                        account: accounts::AccountInput {
                            name: a.name.clone(),
                            kind: a.kind.clone(),
                            is_liquid: a.kind != "deposit",
                            color: ACCOUNT_COLORS[i % ACCOUNT_COLORS.len()].to_string(),
                        },
                        opening_balance_cents: a.balance_cents,
                        opening_date: today.clone(),
                    },
                )
            })
            .collect::<Result<Vec<_>>>()?;
        let main = created.iter().find(|a| a.kind == "checking").or(created.first());

        if let (Some(income), Some(main)) = (&input.income, main) {
            recurring::create(
                ctx,
                &recurring::RecurringInput {
                    name: income.name.clone(),
                    kind: "income".into(),
                    amount_cents: income.amount_cents,
                    account_id: main.id,
                    category_id: seed::category_id_by_key(ctx, "salary")?,
                    frequency: Frequency::Monthly,
                    interval: 1,
                    start_date: next_day_of_month(&today, income.day_of_month as u32),
                    end_date: None,
                    is_bill: false,
                    bill_type: None,
                    auto_register: false,
                    notes: None,
                },
            )?;
        }

        let month = month_of(&today);
        for e in &input.essential_expenses {
            if let Some(category_id) = seed::category_id_by_key(ctx, &e.category_key)? {
                budgets::set(
                    ctx,
                    &budgets::SetBudgetInput { category_id, month: month.clone(), amount_cents: Some(e.amount_cents) },
                )?;
            }
        }

        if let Some(goal) = &input.savings_goal {
            pots::create_goal(
                ctx,
                &pots::GoalInput {
                    name: goal.name.clone(),
                    target_cents: goal.target_cents,
                    target_date: goal.target_date.clone(),
                    planned_monthly_cents: None,
                    account_id: None,
                    color: "sky".into(),
                    icon: "piggy-bank".into(),
                },
            )?;
        }

        let fund = pots::ensure_emergency_pot(ctx)?;
        if let Some(ef) = &input.emergency_fund {
            settings::set_emergency_target_months(ctx, ef.target_months)?;
            if ef.current_cents > 0 {
                pots::add_movement(
                    ctx,
                    &pots::PotMovementInput {
                        pot_id: fund.id,
                        amount_cents: ef.current_cents,
                        date: today.clone(),
                        note: Some(msg::EMERGENCY_OPENING_NOTE.to_string()),
                    },
                )?;
            }
        }

        if let (true, Some(password)) = (input.backup.enable, input.backup.password.as_ref()) {
            let mut b = settings::backup(ctx)?;
            b.folder = Some(default_backup_folder.to_string());
            b.auto_enabled = true;
            b.password = Some(password.clone());
            settings::set_backup(ctx, &b)?;
        }

        settings::set_onboarding_completed(ctx, true)
    })
}

#[cfg(test)]
mod tests {
    use super::next_day_of_month;

    #[test]
    fn next_day() {
        assert_eq!(next_day_of_month("2024-01-10", 25), "2024-01-25");
        assert_eq!(next_day_of_month("2024-01-10", 10), "2024-01-10");
        assert_eq!(next_day_of_month("2024-01-31", 5), "2024-02-05");
        assert_eq!(next_day_of_month("2024-02-10", 31), "2024-02-29");
        assert_eq!(next_day_of_month("2024-01-31", 30), "2024-02-29");
    }
}
