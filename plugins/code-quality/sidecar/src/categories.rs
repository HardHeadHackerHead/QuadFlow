//! What kind of file a tokei language is: program source, markup, styles, config/data, docs or
//! build/infra. Only `Source` counts towards "lines of code", the comment ratio and complexity.

use serde::Serialize;
use tokei::LanguageType::{self, *};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Source,
    Markup,
    Styles,
    Config,
    Docs,
    Build,
}

impl Category {
    pub const ALL: [Category; 6] = [
        Category::Source,
        Category::Markup,
        Category::Styles,
        Category::Config,
        Category::Docs,
        Category::Build,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Category::Source => "source",
            Category::Markup => "markup",
            Category::Styles => "styles",
            Category::Config => "config",
            Category::Docs => "docs",
            Category::Build => "build",
        }
    }
}

pub fn category(lang: LanguageType) -> Category {
    match lang {
        // Templates and markup. Component formats with script (Vue, Svelte, Astro, Razor) are source.
        Html | Svg | Xaml | AvaloniaXaml | Handlebars | Mustache | Jinja2 | Liquid | Twig | Pug
        | Haml | Hamlet | Tera | Velocity | FreeMarker | Gohtml | Templ | Blade | Dust | Cassius
        | Julius | Lucius | XSL | PlantUml | D2 => Category::Markup,

        Css | Sass | Less | Stylus | PostCss => Category::Styles,

        Json | Yaml | Toml | Xml | Ini | RON | NuGetConfig | XcodeConfig | DotNetResource | Edn
        | Jsonnet | Cue | Dhall | ForgeConfig | ModuleDef | Po | Protobuf | Thrift | FlatBuffers
        | Graphql | Sql | IntelHex | Hex | FEN | VisualStudioProject | VisualStudioSolution
        | UnrealPlugin | UnrealProject | UrWebProject | VerilogArgsFile | Bean | Hledger
        | DeviceTree | GodotTextScene | OpenType => Category::Config,

        Markdown | Mdx | Text | ReStructuredText | AsciiDoc | Org | Tex | Typst | Djot
        | UnrealDeveloperMarkdown | Jupyter => Category::Docs,

        Dockerfile | Makefile | CMake | Meson | Bazel | Nix | Hcl | Autoconf | Automake | MsBuild
        | Scons | Just | Rakefile | PacmanMakepkg | RPMSpecfile | Ebuild | Bitbake | Bicep
        | Cabal | LinkerScript | M4 | Snakemake | Nextflow | Puppet => Category::Build,

        _ => Category::Source,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_common_languages() {
        assert_eq!(category(TypeScript), Category::Source);
        assert_eq!(category(Rust), Category::Source);
        assert_eq!(category(Vue), Category::Source);
        assert_eq!(category(Json), Category::Config);
        assert_eq!(category(Toml), Category::Config);
        assert_eq!(category(Markdown), Category::Docs);
        assert_eq!(category(Css), Category::Styles);
        assert_eq!(category(Html), Category::Markup);
        assert_eq!(category(Dockerfile), Category::Build);
    }
}
