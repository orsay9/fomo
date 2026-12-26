#import <Foundation/Foundation.h>
#import <Security/Security.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        SecKeychainRef keychain = NULL;
        SecTrustedApplicationRef signer = NULL;
        SecAccessRef access = NULL;
        if (argc != 2 || SecKeychainOpen(argv[1], &keychain) != errSecSuccess ||
            SecTrustedApplicationCreateFromPath("/usr/bin/codesign", &signer) != errSecSuccess ||
            SecAccessCreate(CFSTR("fomo Local Development"), (__bridge CFArrayRef)@[(__bridge id)signer], &access) != errSecSuccess)
            return 1;

        // 표준 입력 파이프만 사용한다. 개인 키는 서명만 가능하고 내보낼 수 없다.
        NSData *input = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        SecExternalFormat format = kSecFormatPEMSequence;
        SecExternalItemType type = kSecItemTypeAggregate;
        NSArray *usage = @[(__bridge id)kSecAttrCanSign];
        NSArray *attributes = @[(__bridge id)kSecAttrIsPermanent, (__bridge id)kSecAttrIsSensitive];
        SecItemImportExportKeyParameters params = {
            .version = SEC_KEY_IMPORT_EXPORT_PARAMS_VERSION,
            .flags = kSecKeyImportOnlyOne,
            .accessRef = access,
            .keyUsage = (__bridge CFArrayRef)usage,
            .keyAttributes = (__bridge CFArrayRef)attributes
        };
        CFArrayRef items = NULL;
        OSStatus result = SecItemImport((__bridge CFDataRef)input, NULL, &format, &type, 0, &params, keychain, &items);
        if (result == errSecSuccess) {
            result = errSecItemNotFound;
            // 이번 요청에서 가져온 개인 키만 인증서와 같은 이름으로 표시한다.
            for (id item in CFBridgingRelease(items)) {
                if (CFGetTypeID((__bridge CFTypeRef)item) != SecKeyGetTypeID()) continue;
                NSDictionary *query = @{(id)kSecClass: (id)kSecClassKey, (id)kSecValueRef: item};
                NSDictionary *changes = @{(id)kSecAttrLabel: @"fomo Local Development"};
                result = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)changes);
                break;
            }
        }
        if (result) fprintf(stderr, "개발 서명 키 등록 실패 (%d)\n", (int)result);
        return result == errSecSuccess ? 0 : 1;
    }
}
