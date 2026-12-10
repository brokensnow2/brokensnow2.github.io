# jekyll-serve.ps1 — start local Jekyll with Ruby 4.0 compat patch
$port = if ($args[0]) { $args[0] } else { "4000" }
bundle exec ruby -e "class Object; def tainted?; false; end; end; load Gem.bin_path(%q[jekyll], %q[jekyll])" -- serve --watch --livereload --port $port