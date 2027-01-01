#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>

// macOS의 코드 서명 검증은 인증서가 만료된 뒤에도 성공할 수 있다.
static bool validDevelopmentCertificate(SecCertificateRef certificate, CFAbsoluteTime now) {
    CFStringRef name = NULL;
    if (SecCertificateCopyCommonName(certificate, &name) != errSecSuccess ||
        ![CFBridgingRelease(name) isEqual:@"fomo Local Development"]) return false;

    NSArray *dates = @[(id)kSecOIDX509V1ValidityNotBefore, (id)kSecOIDX509V1ValidityNotAfter];
    NSDictionary *values = CFBridgingRelease(SecCertificateCopyValues(certificate, (__bridge CFArrayRef)dates, NULL));
    NSNumber *start = values[dates[0]][(id)kSecPropertyKeyValue];
    NSNumber *end = values[dates[1]][(id)kSecPropertyKeyValue];
    return [start isKindOfClass:NSNumber.class] && [end isKindOfClass:NSNumber.class] &&
        end.doubleValue - start.doubleValue == 86400 &&
        start.doubleValue <= now && now < end.doubleValue;
}

static bool validDevelopmentSignatureAt(CFAbsoluteTime now) {
    @autoreleasepool {
        SecCodeRef code = NULL;
        if (SecCodeCopySelf(kSecCSDefaultFlags, &code) != errSecSuccess) return false;
        CFDictionaryRef info = NULL;
        bool valid = SecCodeCheckValidity(code, kSecCSStrictValidate, NULL) == errSecSuccess &&
            SecCodeCopySigningInformation((SecStaticCodeRef)code, kSecCSSigningInformation, &info) == errSecSuccess;
        CFRelease(code);
        NSDictionary *signature = CFBridgingRelease(info);
        NSArray *chain = signature[(id)kSecCodeInfoCertificates];
        return valid && [signature[(id)kSecCodeInfoIdentifier] isEqual:@"local.fomo.macos"] &&
            chain.count == 1 && validDevelopmentCertificate((__bridge SecCertificateRef)chain.firstObject, now);
    }
}

bool fomo_valid_development_signature(void) {
    return validDevelopmentSignatureAt(CFAbsoluteTimeGetCurrent());
}

// Rust의 백그라운드 인증 작업에서만 호출한다. 암호 입력과 검증은 macOS가 맡는다.
bool fomo_confirm_token_password(void) {
    @autoreleasepool {
        if (NSThread.isMainThread) return false;
        SecAccessControlRef rule = SecAccessControlCreateWithFlags(
            NULL, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, kSecAccessControlDevicePasscode, NULL);
        if (!rule) return false;

        LAContext *context = [LAContext new];
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        __block bool approved = false;
        [context evaluateAccessControl:rule
                             operation:LAAccessControlOperationUseItem
                       localizedReason:@"카카오페이증권 조회·거래 권한 토큰 발급 (주문 검토 및 내역 조회용)"
                                 reply:^(BOOL success, NSError *error) {
            approved = success && error == nil;
            dispatch_semaphore_signal(done);
        }];
        long status = dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 120 * NSEC_PER_SEC));
        [context invalidate];
        CFRelease(rule);
        return status == 0 && approved;
    }
}
