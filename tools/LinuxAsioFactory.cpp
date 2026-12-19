// Compile with a trusted Linux ASIO SDK driver which supplies getDriver().
// The caller owns the returned instance and destroys it before unloading.
#include <common/asiodrvr.h>

extern "C" __attribute__((visibility("default"))) AsioDriver* openstudioCreateASIODriverV1()
{
    return getDriver();
}
