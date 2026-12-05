# shellcheck shell=bash

fhs_root=$1
store_view=$2
shift 2

store_dir=${fhs_root%/*}
roots=("$fhs_root")
policy=()
declare -A read_only_binds=()
sandbox_path=

add_linked_tool_roots() {
  local dir=$1 link target
  for link in "$dir"/*; do
    [[ -L $link && -f $link && -x $link ]] || continue
    target=$(readlink -- "$link") || continue
    if [[ $target != /* ]]; then
      target="$dir/$target"
    fi

    # Keep the first store output so its closure includes any further links.
    target=$(realpath -ms -- "$target")
    if [[ $target != "$store_dir"/* ]]; then
      target=$(realpath -qe -- "$link") || continue
    fi
    if [[ $target == "$store_dir"/* ]]; then
      roots+=("$target")
    fi
  done
}

add_path_roots() {
  local -a dirs
  local dir path host_dir index
  mapfile -d : -t dirs < <(printf '%s:' "$1")
  for dir in "${dirs[@]}"; do
    [[ -d $dir ]] || continue
    path=$(realpath -qe -- "$dir") || continue
    if [[ $path != "$store_dir"/* ]]; then
      if [[ ! $path -ef "$fhs_root$path" ]]; then
        add_linked_tool_roots "$path"
      fi
      continue
    fi
    roots+=("$path")

    dir=$(realpath -ms -- "$dir")
    # Keep relative links such as bin/npm -> ../lib/... inside their store output.
    if [[ $dir != "$path" && -v 'read_only_binds[$dir]' ]]; then
      index=${read_only_binds[$dir]}
      policy[index]=--symlink
      policy[index+1]="$path"
    fi

    # buildFHSEnv redirects host profiles under /etc through /.host-etc.
    if [[ $dir == /etc/* ]]; then
      host_dir="/.host-etc/${dir#/etc/}"
      if [[ $host_dir -ef $path ]]; then
        policy+=(--symlink "$path" "$host_dir")
      fi
    fi
  done
}

while (($#)) && [[ $1 != -- ]]; do
  case $1 in
    --setenv|--ro-bind)
      if [[ $1 == --setenv && $2 == PATH ]]; then
        sandbox_path=$3
      elif [[ $1 == --ro-bind && $2 == /etc && $3 == /etc ]]; then
        for file in passwd group hosts nsswitch.conf resolv.conf os-release localtime \
          ssl/certs/ca-certificates.crt ssl/certs/ca-bundle.crt pki/tls/certs/ca-bundle.crt; do
          policy+=(--ro-bind-try "/etc/$file" "/.host-etc/$file")
        done
      fi
      if [[ $1 == --ro-bind && $2 == "$3" ]]; then
        read_only_binds["$3"]=${#policy[@]}
      fi
      policy+=("$1" "$2" "$3")
      shift 3
      ;;
    *)
      policy+=("$1")
      shift
      ;;
  esac
done
add_path_roots "$sandbox_path"

# Large closures exceed bwrap's argument limit, including when passed via --args.
mount --no-mtab -t tmpfs tmpfs "$store_view"
nix-store --store auto --query --requisites "${roots[@]}" | while IFS= read -r path; do
  target="$store_view/${path##*/}"
  if [[ -L $path ]]; then
    cp -P -- "$path" "$target"
    continue
  fi
  if [[ -f $path ]]; then
    : > "$target"
  fi
  printf '%s %s none rbind,ro=recursive,X-mount.mkdir 0 0\n' "$path" "$target"
done > "$store_view/fstab"
mount --all --internal-only --no-mtab --fstab "$store_view/fstab"
rm "$store_view/fstab"

# bwrap needs to create targets for grants under the store before sealing it.
exec setpriv --inh-caps=-all --ambient-caps=-all \
  bwrap --bind "$store_view" "$store_dir" "${policy[@]}" --remount-ro "$store_dir" "$@"
