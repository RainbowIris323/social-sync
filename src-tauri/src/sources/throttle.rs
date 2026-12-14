//! Each service's limits: how many requests may be in flight at once, and a pause after the
//! service answers that it is busy.

use super::Source;
use crate::net::download::MINUTE_OR_SO_SECONDS;
use crate::storage::{ErrorCode, Result, StorageError};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tokio::sync::{Semaphore, SemaphorePermit};

/// The most requests to Openverse in flight at once.
pub const OPENVERSE_SLOTS: usize = 4;

/// The most requests to Wikimedia's hosts in flight at once.
pub const WIKIMEDIA_SLOTS: usize = 3;

/// How long a service is left alone after a busy answer that gave no wait, and the shortest and
/// longest wait taken from one that did (a day), in seconds.
const DEFAULT_WAIT: u64 = 60;
const MIN_WAIT: u64 = 5;
const MAX_WAIT: u64 = 86_400;

/// What tells the time for the throttle; tests replace it to move time by hand.
pub type Clock = Arc<dyn Fn() -> Instant + Send + Sync>;

/// The `busy` error for a service, naming it. It says to try again in a minute, or later when
/// `left`, the time the service is still left alone, is more than [`MINUTE_OR_SO_SECONDS`].
pub fn busy(source: Source, retry_after: Option<u64>, left: Duration) -> StorageError {
    let when = if left > Duration::from_secs(MINUTE_OR_SO_SECONDS) {
        "later"
    } else {
        "in a minute"
    };
    StorageError::new(
        ErrorCode::Busy,
        format!("{} is busy. Try again {when}.", source.name()),
    )
    .with_retry_after(retry_after)
}

/// How long a service is left alone after a busy answer: the seconds it asked for, kept between
/// 5 and 86,400 (a day), or 60 when it did not say.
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
    /// service is left alone, this fails as `busy` instead: at once, without waiting for a slot,
    /// and again after the wait, in case the service answered busy meanwhile. The slot is given
    /// back when the returned permit is dropped.
    pub async fn enter(&self, now: &Clock) -> Result<SemaphorePermit<'_>> {
        if let Some(left) = self.time_left(now()) {
            return Err(busy(self.source, None, left));
        }
        // The semaphore is never closed, so waiting for a slot cannot fail.
        let slot = self
            .slots
            .acquire()
            .await
            .map_err(|_| busy(self.source, None, Duration::ZERO))?;
        if let Some(left) = self.time_left(now()) {
            return Err(busy(self.source, None, left));
        }
        Ok(slot)
    }

    /// Notes that the service answered busy at `now`: it is left alone for its `Retry-After`,
    /// kept between 5 and 86,400 seconds (60 when it did not say), or longer if it already was.
    /// Returns the `busy` error that names the service, which says when to try again from the
    /// whole time it is now left alone.
    pub fn note_busy(&self, now: Instant, retry_after: Option<u64>) -> StorageError {
        let until = now + busy_wait(retry_after);
        let until = {
            let mut blocked_until = self
                .blocked_until
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            let until = blocked_until.map_or(until, |current| current.max(until));
            *blocked_until = Some(until);
            until
        };
        busy(
            self.source,
            retry_after,
            until.saturating_duration_since(now),
        )
    }

    /// How long the service is still left alone after `now`, or `None` when it is not.
    fn time_left(&self, now: Instant) -> Option<Duration> {
        let blocked_until = self
            .blocked_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        blocked_until
            .filter(|&until| now < until)
            .map(|until| until - now)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_blocked_service_fails_at_once_even_with_no_free_slot() {
        let gate = Gate::new(Source::Openverse, 1);
        let clock: Clock = Arc::new(Instant::now);
        let _held = gate.enter(&clock).await.unwrap();
        gate.note_busy(Instant::now(), Some(60));
        let waited = tokio::time::timeout(Duration::from_millis(200), gate.enter(&clock)).await;
        let error = waited
            .expect("a blocked service must not wait for a slot")
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Busy);
        assert_eq!(error.message, "Openverse is busy. Try again in a minute.");
    }

    #[tokio::test]
    async fn a_slot_is_given_back_and_the_block_ends() {
        let gate = Gate::new(Source::Commons, 1);
        let start = Instant::now();
        let offset = Arc::new(Mutex::new(Duration::ZERO));
        let read = Arc::clone(&offset);
        let clock: Clock = Arc::new(move || start + *read.lock().unwrap());
        drop(gate.enter(&clock).await.unwrap());
        let error = gate.note_busy(start, None);
        assert_eq!(
            error.message,
            "Wikimedia Commons is busy. Try again in a minute."
        );
        *offset.lock().unwrap() = Duration::from_secs(59);
        assert_eq!(gate.enter(&clock).await.unwrap_err().code, ErrorCode::Busy);
        *offset.lock().unwrap() = Duration::from_secs(60);
        assert!(gate.enter(&clock).await.is_ok());
    }

    #[test]
    fn the_wait_after_a_busy_answer_is_clamped() {
        assert_eq!(busy_wait(None), Duration::from_secs(60));
        assert_eq!(busy_wait(Some(0)), Duration::from_secs(5));
        assert_eq!(busy_wait(Some(1)), Duration::from_secs(5));
        assert_eq!(busy_wait(Some(120)), Duration::from_secs(120));
        assert_eq!(busy_wait(Some(9999)), Duration::from_secs(9999));
        assert_eq!(busy_wait(Some(86_400)), Duration::from_secs(86_400));
        assert_eq!(busy_wait(Some(1_000_000)), Duration::from_secs(86_400));
    }

    #[tokio::test]
    async fn a_long_wait_says_later_until_less_than_ninety_seconds_are_left() {
        let gate = Gate::new(Source::Openverse, 1);
        let start = Instant::now();
        let offset = Arc::new(Mutex::new(Duration::ZERO));
        let read = Arc::clone(&offset);
        let clock: Clock = Arc::new(move || start + *read.lock().unwrap());
        let later = "Openverse is busy. Try again later.";
        let minute = "Openverse is busy. Try again in a minute.";
        // A wait of an hour: the first refusal and the presses while it runs say later.
        assert_eq!(gate.note_busy(start, Some(3600)).message, later);
        *offset.lock().unwrap() = Duration::from_secs(3000);
        assert_eq!(gate.enter(&clock).await.unwrap_err().message, later);
        // With ninety seconds or less left, a minute is near enough.
        *offset.lock().unwrap() = Duration::from_secs(3510);
        assert_eq!(gate.enter(&clock).await.unwrap_err().message, minute);
        *offset.lock().unwrap() = Duration::from_secs(3600);
        assert!(gate.enter(&clock).await.is_ok());
        // A wait of ninety seconds says a minute; of ninety-one, later.
        let gate = Gate::new(Source::Openverse, 1);
        assert_eq!(gate.note_busy(start, Some(90)).message, minute);
        // A shorter wait asked while a longer one runs leaves the longer one, and says so.
        assert_eq!(gate.note_busy(start, Some(3600)).message, later);
        assert_eq!(gate.note_busy(start, Some(10)).message, later);
        let gate = Gate::new(Source::Commons, 1);
        assert_eq!(
            gate.note_busy(start, Some(91)).message,
            "Wikimedia Commons is busy. Try again later."
        );
        // A wait the service did not give is the default minute.
        let gate = Gate::new(Source::Commons, 1);
        assert_eq!(
            gate.note_busy(start, None).message,
            "Wikimedia Commons is busy. Try again in a minute."
        );
    }
}
