//! Each service's limits: how many requests may be in flight at once, and a pause after the
//! service answers that it is busy.

use super::Source;
use crate::storage::{ErrorCode, Result, StorageError};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tokio::sync::{Semaphore, SemaphorePermit};

/// The most requests to Openverse in flight at once.
pub const OPENVERSE_SLOTS: usize = 4;

/// The most requests to Wikimedia's hosts in flight at once.
pub const WIKIMEDIA_SLOTS: usize = 3;

/// How long a service is left alone after a busy answer that gave no wait, and the shortest and
/// longest wait taken from one that did, in seconds.
const DEFAULT_WAIT: u64 = 60;
const MIN_WAIT: u64 = 5;
const MAX_WAIT: u64 = 600;

/// What tells the time for the throttle; tests replace it to move time by hand.
pub type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// The `busy` error for a service, naming it.
pub fn busy(source: Source, retry_after: Option<u64>) -> StorageError {
    StorageError::new(
        ErrorCode::Busy,
        format!("{} is busy. Try again in a minute.", source.name()),
    )
    .with_retry_after(retry_after)
}

/// How long a service is left alone after a busy answer: the seconds it asked for, kept between
/// 5 and 600, or 60 when it did not say.
fn busy_wait(retry_after: Option<u64>) -> Duration {
    Duration::from_secs(
        retry_after
            .unwrap_or(DEFAULT_WAIT)
            .clamp(MIN_WAIT, MAX_WAIT),
    )
}

/// One service's share of the requests: how many may be in flight at once, and until when it is
/// left alone after a busy answer.
pub struct Gate {
    source: Source,
    slots: Semaphore,
    blocked_until: Mutex<Option<Instant>>,
}

impl Gate {
    /// Creates the gate of a service that takes `slots` requests at once.
    pub fn new(source: Source, slots: usize) -> Self {
        Self {
            source,
            slots: Semaphore::new(slots),
            blocked_until: Mutex::new(None),
        }
    }

    /// Takes one of the service's slots for a request, waiting for one to be free. While the
    /// service is left alone, this fails as `busy` instead. The slot is given back when the
    /// returned permit is dropped.
    pub async fn enter(&self, now: &Clock) -> Result<SemaphorePermit<'_>> {
        // The semaphore is never closed, so waiting for a slot cannot fail.
        let slot = self
            .slots
            .acquire()
            .await
            .map_err(|_| busy(self.source, None))?;
        if self.is_blocked(now()) {
            return Err(busy(self.source, None));
        }
        Ok(slot)
    }

    /// Notes that the service answered busy at `now`: it is left alone for its `Retry-After`,
    /// kept between 5 and 600 seconds (60 when it did not say), or longer if it already was.
    /// Returns the `busy` error that names the service.
    pub fn note_busy(&self, now: Instant, retry_after: Option<u64>) -> StorageError {
        let until = now + busy_wait(retry_after);
        let mut blocked_until = self
            .blocked_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        *blocked_until = Some(blocked_until.map_or(until, |current| current.max(until)));
        busy(self.source, retry_after)
    }

    /// Whether the service asked to be left alone until after `now`.
    fn is_blocked(&self, now: Instant) -> bool {
        let blocked_until = self
            .blocked_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        blocked_until.is_some_and(|until| now < until)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wait_after_a_busy_answer_is_clamped() {
        assert_eq!(busy_wait(None), Duration::from_secs(60));
        assert_eq!(busy_wait(Some(0)), Duration::from_secs(5));
        assert_eq!(busy_wait(Some(1)), Duration::from_secs(5));
        assert_eq!(busy_wait(Some(120)), Duration::from_secs(120));
        assert_eq!(busy_wait(Some(9999)), Duration::from_secs(600));
    }
}
