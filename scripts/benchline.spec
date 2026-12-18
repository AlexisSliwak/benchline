Name: benchline
Version: %{benchline_version}
Release: 1
Summary: Benchmark executable commands
License: LicenseRef-Benchline
URL: https://github.com/AlexisSliwak/benchline
BuildArch: x86_64

# Keep the prebuilt Electron binaries intact. Their private libraries must
# not satisfy dependencies of unrelated packages on the system.
%global __os_install_post %{nil}
%global _build_id_links none
%global __provides_exclude_from ^/opt/benchline/.*$
%global __requires_exclude ^lib(ffmpeg|vk_swiftshader|vulkan)[.]so.*$

%description
Compare implementations on shared inputs, validate outputs and review
timings, memory usage and saved benchmark results.

%install
mkdir -p "%{buildroot}"
cp -a "$BENCHLINE_PAYLOAD/." "%{buildroot}/"

%files
%defattr(-,root,root,-)
/opt/benchline
/usr/bin/benchline
/usr/share/applications/benchline.desktop
/usr/share/icons/hicolor/256x256/apps/benchline.png
