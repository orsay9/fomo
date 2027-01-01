fn main() {
    println!("cargo:rustc-check-cfg=cfg(fomo_debug_profile)");
    if std::env::var("PROFILE").as_deref() == Ok("debug") {
        println!("cargo:rustc-cfg=fomo_debug_profile");
    }
    if std::env::var_os("CARGO_FEATURE_DEMO").is_none()
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
    {
        println!("cargo:rerun-if-changed=src/token_password.m");
        cc::Build::new()
            .file("src/token_password.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("token_password");
        println!("cargo:rustc-link-lib=framework=LocalAuthentication");
        println!("cargo:rustc-link-lib=framework=Security");
        println!("cargo:rustc-link-lib=framework=Foundation");
    }
    tauri_build::build()
}
