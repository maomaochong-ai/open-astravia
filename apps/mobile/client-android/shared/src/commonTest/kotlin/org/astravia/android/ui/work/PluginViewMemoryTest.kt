package org.astravia.android.ui.work

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class PluginViewMemoryTest {
    private val build = PluginViewMemory.build("host-1", "rev-1")

    @Test
    fun aFailedPageStaysFailedForTheBuildThatFailed() {
        val memory = PluginViewMemory()
        assertNull(memory.failure("t1", build))
        memory.fail("t1", build, "timeout")
        assertEquals("timeout", memory.failure("t1", build))
        assertNull(memory.failure("t2", build), "another call is not affected")
    }

    @Test
    fun aNewPluginRevisionOrHostVersionGetsAnotherTry() {
        val memory = PluginViewMemory()
        memory.fail("t1", build, "timeout")
        assertNull(memory.failure("t1", PluginViewMemory.build("host-1", "rev-2")))
        assertNull(memory.failure("t1", PluginViewMemory.build("host-2", "rev-1")))
        memory.fail("t1", PluginViewMemory.build("host-1", "rev-2"), "remote entry missing")
        assertEquals("remote entry missing", memory.failure("t1", PluginViewMemory.build("host-1", "rev-2")))
    }

    @Test
    fun clearingAFailureLetsThePageTryAgain() {
        val memory = PluginViewMemory()
        memory.fail("t1", build, "timeout")
        memory.fail("t2", build, "timeout")
        memory.clearFailure("t1")
        assertNull(memory.failure("t1", build))
        assertEquals("timeout", memory.failure("t2", build), "another call keeps its failure")
    }

    @Test
    fun remembersTheHeightPerCall() {
        val memory = PluginViewMemory()
        memory.setHeight("t1", 240f)
        assertEquals(240f, memory.height("t1"))
        assertNull(memory.height("t2"))
    }
}
