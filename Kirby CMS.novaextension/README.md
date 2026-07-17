# Kirby Completions for Nova

Static PHP completions generated from the current [Kirby CMS reference](https://getkirby.com/docs/reference) in [Nova's XML completions format](https://docs.nova.app/syntax-reference/completions/).

## What's included

- Kirby template helpers such as `page()`, `snippet()`, and `kirby()`
- Kirby's bundled icon names after an `icon:` key in YAML blueprints
- Contextual methods for documented variables such as `$page->`, `$site->`, `$file->`, and `$field->`
- Static methods such as `Str::`, `Html::`, `F::`, and `A::`
- Documented Kirby class names after `new`
- Support for Nova's built-in `php` and `php_only` syntaxes
- Support for plain and quoted icon values in Nova's built-in `yaml` syntax

## Use in a Nova extension

To test locally, enable extension development in Nova and run:

```sh
nova extension validate /path/to/Kirby.novaextension
nova extension activate /path/to/Kirby.novaextension
```

## Update from the Kirby reference

Generator uses Python's standard library:

```sh
python3 Tools/generate_completions.py
```

For offline generation, save source pages and pass them to the script:

```sh
python3 Tools/generate_completions.py \
  --reference-input reference.html \
  --objects-input objects.html
```

The generated XML is intentionally contextual. Methods are offered only after the variable or static class prefix documented by Kirby, which avoids mixing more than a thousand unrelated methods into every PHP completion request.
