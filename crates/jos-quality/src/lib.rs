//! The J-OS quality gate. Duplication runs on dryer, CRAP scores on crapper, both as libraries;
//! the gate adds the package inventory, the ignore comments and the coverage completeness rules.
//! The icon subset check lives here too because it is the same kind of repo gate.

pub mod coverage;
pub mod crap;
pub mod dry;
pub mod error;
pub mod icons;
pub mod ignores;
pub mod inventory;
pub mod repo;
pub mod syntax;

pub use error::{Error, Result};
