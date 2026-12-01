//! Kioku's domain core. The public API here is the contract in `docs/contracts/core-api.md`;
//! changing it needs an approved issue.

mod collection;
mod error;
mod model;

pub use collection::Collection;
pub use error::{Error, Result};
pub use model::*;
