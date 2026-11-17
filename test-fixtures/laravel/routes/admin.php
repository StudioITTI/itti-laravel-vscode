<?php

use App\Domains\Users\UsersCtrl;

Route::inertia('/', 'Admin/Home')->name('admin.home');
itti_resource_route('users', UsersCtrl::class);
itti_resource_route('users.logins', UsersLoginsCtrl::class, ['index', 'edit']);
