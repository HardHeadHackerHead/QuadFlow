//! Agent context: the registry of context modules ([`registry`]), the
//! writer of the managed region in provider context files ([`writer`],
//! agent-providers.md §7) and the agents' skills of the modules turned on ([`skills`]).
//! Enablement lives in `ProjectConfig.agentContext`; modules on for all projects are written to
//! the agents' user-wide files and skills directories ([`global`]).

pub mod global;
pub mod plugin_state;
pub mod registry;
pub mod skills;
pub mod sources;
pub mod writer;

pub use registry::{ContextModule, ContextModuleInfo, ContextRegistry};
pub use writer::{render_region, sync, ContextFileResult, ContextSyncReport};
