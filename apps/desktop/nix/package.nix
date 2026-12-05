{
  lib,
  appimageTools,
  bubblewrap,
  coreutils,
  desktop-file-utils,
  fetchurl,
  nix,
  util-linux,
  writeShellApplication,
  writeShellScript,
}:

let
  storeView = "/.astravia-store";
  sandbox = writeShellApplication {
    name = "astravia-sandbox-store";
    runtimeInputs = [
      bubblewrap
      coreutils
      nix
      util-linux
    ];
    text = builtins.readFile ./sandbox.sh;
  };
in
appimageTools.wrapType2 (finalAttrs: {
  pname = "astravia";
  version = "0.6.38";

  src = fetchurl {
    url = "https://github.com/openvetta/open-astravia/releases/download/v${finalAttrs.version}/Astravia-${finalAttrs.version}.AppImage";
    hash = "sha256-J55CbQhueI6Lc77/BhZ9hn0nf30zWGDW2qGD3uBlqcw=";
  };

  # AppRun uses unshare to detect whether the Chromium sandbox can run.
  extraPkgs = pkgs: [ pkgs.util-linux ];
  extraBwrapArgs = [
    "--dir"
    storeView
  ];
  extraPreBwrapCmds =
    let
      bwrap = writeShellScript "astravia-bwrap" ''
        exec ${util-linux}/bin/unshare --map-current-user --mount --keep-caps \
          ${lib.getExe sandbox} ${finalAttrs.finalPackage.fhsenv} ${storeView} "$@"
      '';
    in
    ''
      # Nix manages updates for this installation.
      unset APPIMAGE
      export ASTRAVIA_LINUX_BWRAP_PATH="''${ASTRAVIA_LINUX_BWRAP_PATH-${bwrap}}"
    '';

  nativeBuildInputs = [ desktop-file-utils ];

  extraInstallCommands = ''
    cp ${finalAttrs.contents}/*.desktop astravia.desktop
    desktop-file-install --dir="$out/share/applications" \
      --set-key=Exec --set-value="$out/bin/astravia %U" \
      --set-key=StartupWMClass --set-value=astravia \
      --remove-key=X-AppImage-Version astravia.desktop
    cp -r ${finalAttrs.contents}/usr/share/icons "$out/share/"
    install -Dm444 -t "$out/share/mime/packages" ${finalAttrs.contents}/usr/share/mime/packages/Astravia.xml
  '';

  meta = {
    description = "Astravia AI agent desktop application";
    homepage = "https://www.openvetta.com";
    platforms = [ "x86_64-linux" ];
    license = lib.licenses.asl20;
  };
})
