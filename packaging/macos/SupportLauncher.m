// Separate, user-launched executable. Never linked into or invoked by the DAW.
#import <Cocoa/Cocoa.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv)
{
    @autoreleasepool {
        NSString *bundle = NSBundle.mainBundle.bundlePath;
        // Gatekeeper can translocate each app into its own private directory.
        // Only execute the native runtime sealed inside this bundle.
#if defined(__arm64__)
        NSString *architecture = @"arm64";
#else
        NSString *architecture = @"x86_64";
#endif
        NSString *target = [bundle stringByAppendingPathComponent:
            [NSString stringWithFormat:@"Contents/Helpers/%@/OpenStudioSupport.app/Contents/MacOS/OpenStudioSupport", architecture]];
        char **arguments = calloc((size_t)argc + 1, sizeof(char *));
        if (arguments != NULL) {
            arguments[0] = (char *)target.fileSystemRepresentation;
            for (int index = 1; index < argc; ++index) arguments[index] = argv[index];
            execv(arguments[0], arguments);
            free(arguments);
        }
        if (argc > 1)
            return 1;
        [NSApplication sharedApplication];
        NSAlert *alert = [[NSAlert alloc] init];
        alert.messageText = @"OpenStudio Support could not open";
        alert.informativeText = @"The bundled diagnostics could not start. Reinstall OpenStudio Support from the verified disk image for your version.";
        [alert runModal];
        return 1;
    }
}
