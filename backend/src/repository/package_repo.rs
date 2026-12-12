use sqlx::SqlitePool;

use crate::domain::models::VipPackage;
use crate::error::AppResult;

pub struct PackageRepo;

impl PackageRepo {
    pub async fn list_by_streamer(
        pool: &SqlitePool,
        streamer_id: &str,
    ) -> AppResult<Vec<VipPackage>> {
        let rows = sqlx::query_as::<_, VipPackage>(
            "SELECT * FROM vip_packages WHERE streamer_id = ? ORDER BY source_type ASC, min_amount DESC, tier_weight DESC",
        )
        .bind(streamer_id)
        .fetch_all(pool)
        .await?;
        Ok(rows)
    }

    pub async fn find_by_id(
        pool: &SqlitePool,
        id: &str,
    ) -> AppResult<Option<VipPackage>> {
        let row = sqlx::query_as::<_, VipPackage>("SELECT * FROM vip_packages WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await?;
        Ok(row)
    }

    pub async fn create(pool: &SqlitePool, pkg: &VipPackage) -> AppResult<()> {
        sqlx::query(
            "INSERT INTO vip_packages (
                id, streamer_id, source_type, trigger_key, min_amount,
                label, tier_weight, matches_granted, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&pkg.id)
        .bind(&pkg.streamer_id)
        .bind(&pkg.source_type)
        .bind(&pkg.trigger_key)
        .bind(pkg.min_amount)
        .bind(&pkg.label)
        .bind(pkg.tier_weight)
        .bind(pkg.matches_granted)
        .bind(pkg.is_active)
        .bind(&pkg.created_at)
        .bind(&pkg.updated_at)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn update(pool: &SqlitePool, pkg: &VipPackage) -> AppResult<()> {
        sqlx::query(
            "UPDATE vip_packages SET
                trigger_key = ?,
                min_amount = ?,
                label = ?,
                tier_weight = ?,
                matches_granted = ?,
                is_active = ?,
                updated_at = ?
             WHERE id = ? AND streamer_id = ?",
        )
        .bind(&pkg.trigger_key)
        .bind(pkg.min_amount)
        .bind(&pkg.label)
        .bind(pkg.tier_weight)
        .bind(pkg.matches_granted)
        .bind(pkg.is_active)
        .bind(&pkg.updated_at)
        .bind(&pkg.id)
        .bind(&pkg.streamer_id)
        .execute(pool)
        .await?;
        Ok(())
    }

    pub async fn delete(pool: &SqlitePool, streamer_id: &str, id: &str) -> AppResult<u64> {
        let res = sqlx::query("DELETE FROM vip_packages WHERE id = ? AND streamer_id = ?")
            .bind(id)
            .bind(streamer_id)
            .execute(pool)
            .await?;
        Ok(res.rows_affected())
    }

    /// Match an active VIP package by exact trigger_key (case-insensitive) or highest min_amount <= amount.
    pub async fn match_package(
        pool: &SqlitePool,
        streamer_id: &str,
        source_type: &str,
        trigger_key: Option<&str>,
        amount: i64,
    ) -> AppResult<Option<VipPackage>> {
        if let Some(key) = trigger_key {
            let exact = sqlx::query_as::<_, VipPackage>(
                "SELECT * FROM vip_packages
                 WHERE streamer_id = ? AND source_type = ? AND is_active = 1
                   AND LOWER(trigger_key) = LOWER(?)
                 ORDER BY tier_weight DESC LIMIT 1",
            )
            .bind(streamer_id)
            .bind(source_type)
            .bind(key)
            .fetch_optional(pool)
            .await?;

            if exact.is_some() {
                return Ok(exact);
            }
        }

        let by_amount = sqlx::query_as::<_, VipPackage>(
            "SELECT * FROM vip_packages
             WHERE streamer_id = ? AND source_type = ? AND is_active = 1
               AND min_amount > 0 AND min_amount <= ?
             ORDER BY min_amount DESC, tier_weight DESC LIMIT 1",
        )
        .bind(streamer_id)
        .bind(source_type)
        .bind(amount)
        .fetch_optional(pool)
        .await?;

        Ok(by_amount)
    }
}
