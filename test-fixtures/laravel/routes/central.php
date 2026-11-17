<?php

Route::middleware(['auth'])->group(function () {
	itti_resource_route('admin_users.logins', AdminUsersLoginsCtrl::class, ['index', 'edit']);
	Route::group(['as' => 'tools.'], function () {
		Route::get('x', fn () => 1)->name('run');
	});
	foreach (array_keys(config('subjects.list', [])) as $subject) {
		Route::get("r/$subject", fn () => 1)->name("req.$subject.edit");
	}
	foreach ($unknown as $u) {
		Route::get('u', fn () => 1)->name("dyn.$u.show");
	}
});
