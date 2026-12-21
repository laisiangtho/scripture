// turn: tell a booted simulator that the device has been turned.
//
//   turn -d <udid> <upright|left|right>
//   clang -fobjc-arc -framework Foundation -o turn turn.m
//
// Xcode has no command that turns a simulator run without its window. This
// sends the device the event its window sends: a GSEvent of the kind "the
// orientation changed" to the simulator's PurpleWorkspacePort, found through
// CoreSimulator. Neither is documented by Apple, so a new Xcode may break
// it. Built and run only by the Simulator workflow (scripts/sim/shots.sh),
// on the Mac, against the simulator: no part of the app.

#import <Foundation/Foundation.h>
#import <mach/mach.h>
#import <mach/mach_time.h>
#import <dlfcn.h>
#import <objc/message.h>

typedef struct { double x, y; } Spot;
// GSEventRecord, as the simulator's own tools lay it out (64-bit).
typedef struct {
    uint32_t type;
    uint32_t subtype;
    Spot location;
    Spot windowLocation;
    int32_t windowContextId;
    uint64_t timestamp;
    void *window;
    uint32_t flags;
    uint32_t senderPID;
    long infoSize;
} Record;
typedef struct {
    mach_msg_header_t header;
    Record record;
    uint32_t orientation;
} Message;

enum { kOrientationChanged = 50, kMessageID = 0x7B, kMessageSize = 108 };

static id findDevice(NSString *udid) {
    if (!dlopen("/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator", RTLD_NOW)) {
        fprintf(stderr, "cannot load CoreSimulator: %s\n", dlerror()); exit(1);
    }
    NSString *developerDir = NSProcessInfo.processInfo.environment[@"DEVELOPER_DIR"] ?: @"/Applications/Xcode.app/Contents/Developer";
    NSError *err = nil;
    id context = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(NSClassFromString(@"SimServiceContext"),
        NSSelectorFromString(@"sharedServiceContextForDeveloperDir:error:"), developerDir, &err);
    id set = ((id (*)(id, SEL, NSError **))objc_msgSend)(context, NSSelectorFromString(@"defaultDeviceSetWithError:"), &err);
    if (!set) { fprintf(stderr, "no device set: %s\n", err.description.UTF8String); exit(1); }
    for (id device in [set valueForKey:@"devices"]) {
        if ([[[device valueForKey:@"UDID"] UUIDString] caseInsensitiveCompare:udid] != NSOrderedSame) continue;
        if ([[device valueForKey:@"state"] unsignedLongLongValue] != 3) { fprintf(stderr, "device %s is not booted\n", udid.UTF8String); exit(1); }
        return device;
    }
    fprintf(stderr, "no device %s\n", udid.UTF8String); exit(1);
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        NSString *udid = nil, *how = nil;
        for (int i = 1; i < argc; i++) {
            if (!strcmp(argv[i], "-d") && i + 1 < argc) udid = @(argv[++i]);
            else how = @(argv[i]);
        }
        // UIDeviceOrientation: 1 upright, 3 turned to the left, 4 to the right.
        NSNumber *value = @{ @"upright": @1, @"left": @3, @"right": @4 }[how ?: @""];
        if (!udid || !value) { fprintf(stderr, "usage: turn -d <udid> <upright|left|right>\n"); return 2; }
        if (sizeof(Record) != 80) { fprintf(stderr, "the event's layout is not the one expected (%zu)\n", sizeof(Record)); return 1; }

        NSError *err = nil;
        mach_port_t port = ((mach_port_t (*)(id, SEL, NSString *, NSError **))objc_msgSend)(
            findDevice(udid), NSSelectorFromString(@"lookup:error:"), @"PurpleWorkspacePort", &err);
        if (port == MACH_PORT_NULL) { fprintf(stderr, "no PurpleWorkspacePort: %s\n", err.description.UTF8String); return 1; }

        Message message;
        memset(&message, 0, sizeof(message));
        message.header.msgh_bits = MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0);
        message.header.msgh_size = kMessageSize;
        message.header.msgh_remote_port = port;
        message.header.msgh_id = kMessageID;
        message.record.type = kOrientationChanged;
        message.record.timestamp = mach_absolute_time();
        message.record.infoSize = sizeof(uint32_t);
        message.orientation = value.unsignedIntValue;
        kern_return_t sent = mach_msg(&message.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT, kMessageSize, 0, MACH_PORT_NULL, 2000, MACH_PORT_NULL);
        if (sent != KERN_SUCCESS) { fprintf(stderr, "not sent: %s\n", mach_error_string(sent)); return 1; }
        printf("turned %s\n", how.UTF8String);
    }
    return 0;
}
